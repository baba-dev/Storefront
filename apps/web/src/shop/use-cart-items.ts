import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { ShopProduct, ShopVariant } from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import type { CartLine } from './cart';
import { useShopApi } from './shop-context';

/**
 * ok: can be ordered. unavailable: gone, hidden or no longer sold. in_store: listed but not sold online.
 * The cart only stores variant ids, so everything shown here is read fresh from the shop; nothing priced is trusted from storage.
 */
export type CartItemState = 'ok' | 'unavailable' | 'in_store';
export type CartItem = { line: CartLine; product: ShopProduct | null; variant: ShopVariant | null; state: CartItemState };

const SCAN_PAGES = 5;
const notFound = (e: unknown) => e instanceof StorefrontApiError && e.status === 404;

/** Loads each distinct product once (carts are small), and scans the catalogue for lines saved without a product id. */
export function useCartItems(lines: CartLine[]) {
  const shopApi = useShopApi();
  const productIds = useMemo(() => [...new Set(lines.flatMap((l) => (l.productId ? [l.productId] : [])))].sort(), [lines]);
  const orphanIds = useMemo(() => lines.filter((l) => !l.productId).map((l) => l.variantId).sort(), [lines]);

  const productQueries = useQueries({
    queries: productIds.map((id) => ({
      queryKey: ['shop', 'product', id], queryFn: ({ signal }: { signal: AbortSignal }) => shopApi.product(id, signal),
      staleTime: 10_000, retry: (n: number, e: unknown) => !notFound(e) && n < 2,
    })),
  });
  const scan = useQuery({
    queryKey: ['shop', 'cart-scan', orphanIds], enabled: orphanIds.length > 0, staleTime: 10_000,
    queryFn: async ({ signal }) => {
      const found = new Map<string, ShopProduct>();
      let cursor: string | undefined;
      for (let page = 0; page < SCAN_PAGES; page++) {
        const result = await shopApi.products({ limit: 100, cursor }, signal);
        for (const p of result.products) for (const v of p.variants) if (orphanIds.includes(v.id)) found.set(v.id, p);
        if (found.size === orphanIds.length || !result.cursor) break;
        cursor = result.cursor;
      }
      return [...found].map(([variantId, product]) => ({ variantId, product }));
    },
  });

  const byProduct = new Map<string, { product?: ShopProduct; missing: boolean; pending: boolean; failed: boolean }>();
  productIds.forEach((id, i) => {
    const q = productQueries[i];
    const missing = notFound(q?.error);
    // A 404 on refetch means the shop no longer sells it: never keep showing the old data as orderable.
    byProduct.set(id, { product: missing ? undefined : q?.data, missing, pending: !q || q.isPending, failed: !!q?.error && !notFound(q.error) });
  });
  const scanned = new Map((scan.data ?? []).map((r) => [r.variantId, r.product]));

  let loading = false, failed = false;
  const items: CartItem[] = lines.map((line) => {
    let product: ShopProduct | null = null;
    if (line.productId) {
      const entry = byProduct.get(line.productId);
      if (entry?.pending) loading = true;
      if (entry?.failed) failed = true;
      product = entry?.product ?? null;
    } else {
      if (scan.isPending && orphanIds.length) loading = true;
      if (scan.error) failed = true;
      product = scanned.get(line.variantId) ?? null;
    }
    const variant = product?.variants.find((v) => v.id === line.variantId) ?? null;
    const state: CartItemState = !product || !variant ? 'unavailable' : variant.sellable ? 'ok' : 'in_store';
    return { line, product, variant, state };
  });

  const refetch = () => { productQueries.forEach((q) => void q.refetch()); void scan.refetch(); };
  return { items, loading, failed, refetch };
}

/** Items the server would refuse outright: they must be removed before ordering. */
export const blocking = (items: CartItem[]) => items.filter((i) => i.state !== 'ok');

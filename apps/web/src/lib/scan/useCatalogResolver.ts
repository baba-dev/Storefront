import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { scanCodeKey } from '@storefront/domain';
import { useToast, useAnnounce } from '@storefront/ui';
import type { Product, Variant } from '../../api';
import { useUnknownCode } from '../../features/barcodes/useUnknownCode';
import { useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';
import { resolveScan, type ResolveResult } from './resolve';
import { useScan } from './ScanProvider';

export type CatalogHit = { product: Product; variant: Variant };
const indexes = new WeakMap<readonly Product[], Map<string, CatalogHit[]>>();

function indexOf(products: readonly Product[]): Map<string, CatalogHit[]> {
  const cached = indexes.get(products);
  if (cached) return cached;
  const map = new Map<string, CatalogHit[]>();
  for (const product of products) for (const variant of product.variants) {
    for (const code of new Set([variant.barcode, ...(variant.barcodeAliases ?? [])])) {
      if (!code) continue;
      const key = scanCodeKey(code);
      const list = map.get(key) ?? [];
      if (!list.some((h) => h.variant.id === variant.id)) list.push({ product, variant });
      map.set(key, list);
    }
  }
  indexes.set(products, map);
  return map;
}

/** Resolve a scanned code to a catalog hit: loaded catalog first, then the server (serial, exact, scale label). */
export function useCatalogResolver(): (code: string) => Promise<ResolveResult<CatalogHit>> {
  const { api, workspace } = useSession();
  const storeId = workspace.storeId;
  const qc = useQueryClient();
  return useCallback(async (code) => {
    const products = await qc.ensureQueryData({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
    const { browserOnline, serviceReachable } = useConnectivity.getState();
    return resolveScan<CatalogHit>(code, {
      index: indexOf(products), online: browserOnline && serviceReachable, storeId: storeId ?? undefined,
      lookup: async (c, s) => {
        const variant = await api.findVariantByCode(c, s);
        if (!variant) return null;
        let product = products.find((p) => p.variants.some((x) => x.id === variant.id));
        if (!product) { // the cached catalog is out of date (another device added it): reload, never make a product up
          const fresh = await qc.fetchQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts(), staleTime: 0 });
          product = fresh.find((p) => p.variants.some((x) => x.id === variant.id));
        }
        if (!product) throw new Error('product not found');
        return { product, variant };
      },
    });
  }, [api, qc, storeId]);
}

/** Resolve a scan and hand the product to `onHit`; every other outcome is explained, never silent. Unknown codes offer linking. */
export function useResolveScan({ onHit }: { onHit: (hit: CatalogHit) => void }): (code: string) => Promise<void> {
  const resolve = useCatalogResolver();
  const toast = useToast();
  const announce = useAnnounce();
  const { dispatch } = useScan();
  const reportUnknown = useUnknownCode(useCallback((code: string) => dispatch(code, 'manual'), [dispatch]));
  return useCallback(async (code) => {
    const r = await resolve(code);
    if (r.kind === 'found') { onHit(r.item); return; }
    const say = (m: string) => { toast.show(m, 'danger'); announce(m, true); };
    if (r.kind === 'ambiguous') say('More than one product has this code. Search by name instead.');
    else if (r.kind === 'error') say('Unable to verify the code. Try again or search by name.');
    else if (r.offline) say('You are offline and this code is not in the saved catalog.');
    else reportUnknown(code, `No product found for ${code}.`);
  }, [resolve, onHit, toast, announce, reportUnknown]);
}

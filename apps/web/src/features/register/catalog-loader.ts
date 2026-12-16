import type { Product } from '../../api';
import { StorefrontApiError } from '../../lib/api';

export type BootstrapPage = { products: Product[]; nextCursor?: string | null };
export type CatalogSnapshot = { products: Product[]; pages: number; done: boolean };

const MAX_PAGES = 5000;

/**
 * Streams the register bootstrap pages one at a time. After every page it yields a fresh,
 * name-sorted snapshot of everything loaded so far; the last snapshot has `done: true`.
 * Snapshots are never mutated after they are yielded.
 */
export async function* streamCatalogPages(
  fetchPage: (cursor?: string) => Promise<BootstrapPage>,
  maxPages: number = MAX_PAGES,
): AsyncGenerator<CatalogSnapshot> {
  const byProduct = new Map<string, Product>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await fetchPage(cursor);
    pages += 1;
    for (const p of page.products) {
      const prior = byProduct.get(p.id);
      if (prior) {
        const ids = new Set(prior.variants.map((v) => v.id));
        byProduct.set(p.id, { ...prior, variants: [...prior.variants, ...p.variants.filter((v) => !ids.has(v.id))] });
      } else byProduct.set(p.id, { ...p, variants: [...p.variants] });
    }
    cursor = page.nextCursor ?? undefined;
    if (cursor) {
      if (seen.has(cursor) || pages >= maxPages) {
        throw new StorefrontApiError('CATALOG_PAGINATION_FAILED', 'The catalog could not be loaded completely. Retry before selling.', 503);
      }
      seen.add(cursor);
    }
    yield { products: [...byProduct.values()].sort((a, b) => a.name.localeCompare(b.name)), pages, done: !cursor };
  } while (cursor);
}

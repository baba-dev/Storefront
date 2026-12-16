import { describe, expect, it } from 'vitest';
import type { Product } from '../../api';
import { streamCatalogPages, type BootstrapPage, type CatalogSnapshot } from './catalog-loader';

const variant = (id: string) => ({ id }) as unknown as Product['variants'][number];
const product = (id: string, name: string, variantIds: string[]): Product =>
  ({ id, name, active: true, variants: variantIds.map(variant) }) as Product;

const pager = (pages: BootstrapPage[]) => {
  const cursors: Array<string | undefined> = [];
  return {
    cursors,
    fetchPage: async (cursor?: string): Promise<BootstrapPage> => {
      cursors.push(cursor);
      const index = cursor ? Number(cursor) : 0;
      return pages[index]!;
    },
  };
};
const collect = async (gen: AsyncGenerator<CatalogSnapshot>) => {
  const out: CatalogSnapshot[] = [];
  for await (const snap of gen) out.push(snap);
  return out;
};

describe('streamCatalogPages', () => {
  it('yields one growing snapshot per page and marks only the last as done', async () => {
    const { fetchPage } = pager([
      { products: [product('b', 'Banana', ['b1'])], nextCursor: '1' },
      { products: [product('a', 'Apple', ['a1'])], nextCursor: '2' },
      { products: [product('c', 'Cherry', ['c1'])], nextCursor: null },
    ]);
    const snaps = await collect(streamCatalogPages(fetchPage));
    expect(snaps.map((s) => s.pages)).toEqual([1, 2, 3]);
    expect(snaps.map((s) => s.done)).toEqual([false, false, true]);
    expect(snaps.map((s) => s.products.length)).toEqual([1, 2, 3]);
    expect(snaps[2]!.products.map((p) => p.name)).toEqual(['Apple', 'Banana', 'Cherry']);
  });

  it('unions the variants of a product that is split across pages', async () => {
    const { fetchPage } = pager([
      { products: [product('p', 'Shirt', ['v1', 'v2'])], nextCursor: '1' },
      { products: [product('p', 'Shirt', ['v2', 'v3'])], nextCursor: null },
    ]);
    const snaps = await collect(streamCatalogPages(fetchPage));
    const last = snaps[snaps.length - 1]!;
    expect(last.products).toHaveLength(1);
    expect(last.products[0]!.variants.map((v) => v.id)).toEqual(['v1', 'v2', 'v3']);
  });

  it('does not mutate a snapshot that was already yielded', async () => {
    const { fetchPage } = pager([
      { products: [product('p', 'Shirt', ['v1'])], nextCursor: '1' },
      { products: [product('p', 'Shirt', ['v2'])], nextCursor: null },
    ]);
    const snaps = await collect(streamCatalogPages(fetchPage));
    expect(snaps[0]!.products[0]!.variants.map((v) => v.id)).toEqual(['v1']);
  });

  it('rejects a repeated cursor as an incomplete catalog', async () => {
    const { fetchPage } = pager([
      { products: [product('a', 'Apple', ['a1'])], nextCursor: '1' },
      { products: [product('b', 'Banana', ['b1'])], nextCursor: '1' },
    ]);
    await expect(collect(streamCatalogPages(fetchPage))).rejects.toMatchObject({ code: 'CATALOG_PAGINATION_FAILED', status: 503 });
  });

  it('rejects when the page cap is exceeded', async () => {
    const fetchPage = async (cursor?: string): Promise<BootstrapPage> => ({ products: [], nextCursor: String(Number(cursor ?? 0) + 1) });
    await expect(collect(streamCatalogPages(fetchPage, 3))).rejects.toMatchObject({ code: 'CATALOG_PAGINATION_FAILED' });
  });

  it('resolves an empty catalog as one complete snapshot', async () => {
    const { fetchPage } = pager([{ products: [], nextCursor: null }]);
    const snaps = await collect(streamCatalogPages(fetchPage));
    expect(snaps).toEqual([{ products: [], pages: 1, done: true }]);
  });

  it('propagates a later page failure after the first snapshot was delivered', async () => {
    const seen: CatalogSnapshot[] = [];
    const fetchPage = async (cursor?: string): Promise<BootstrapPage> => {
      if (cursor) throw new Error('network down');
      return { products: [product('a', 'Apple', ['a1'])], nextCursor: '1' };
    };
    await expect((async () => { for await (const s of streamCatalogPages(fetchPage)) seen.push(s); })()).rejects.toThrow('network down');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.done).toBe(false);
  });
});

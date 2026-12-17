import { describe, expect, it, vi } from 'vitest';
import type { Product } from '../../api';
import type { CatalogSnapshot } from './catalog-loader';
import type { Api } from '../../api';
import type { Scope } from '../../lib/offline-db';
import { isCatalogLoading, loadCatalog, startBackgroundLoad, type CatalogResult, type Sellable } from './catalog';

const sellable = (variantId: string): Sellable => ({ variantId, name: variantId }) as unknown as Sellable;
const snap = (ids: string[], pages: number, done: boolean): CatalogSnapshot => ({ products: ids.map((id) => ({ id }) as unknown as Product), pages, done });
const toItems = (products: Product[]) => products.map((p) => sellable(p.id));

async function* stream(snaps: CatalogSnapshot[], failAfter?: number): AsyncGenerator<CatalogSnapshot> {
  for (let i = 0; i < snaps.length; i++) {
    if (failAfter === i) throw new Error('page failed');
    yield snaps[i]!;
  }
  if (failAfter === snaps.length) throw new Error('page failed');
}
const harness = () => {
  const published: CatalogResult[] = [];
  return {
    published,
    publish: (r: CatalogResult) => { published.push(r); },
    persist: vi.fn(async (_items: Sellable[]) => {}),
    readFallback: vi.fn(async (): Promise<Sellable[]> => []),
  };
};

describe('startBackgroundLoad', () => {
  it('persists the cache exactly once, only after the final page', async () => {
    const h = harness();
    const persistedAtPublish: number[] = [];
    const publish = (r: CatalogResult) => { h.publish(r); persistedAtPublish.push(h.persist.mock.calls.length); };
    await startBackgroundLoad({
      scopeKey: 'k-persist', isCurrent: () => true, toItems, publish, persist: h.persist, readFallback: h.readFallback,
      stream: stream([snap(['a'], 2, false), snap(['a', 'b'], 3, true)]),
    });
    expect(h.published.map((r) => r.complete)).toEqual([false, true]);
    expect(persistedAtPublish).toEqual([0, 0]);
    expect(h.persist).toHaveBeenCalledTimes(1);
    expect(h.persist.mock.calls[0]![0].map((i) => i.variantId)).toEqual(['a', 'b']);
  });

  it('lets only the newest load for a scope publish', async () => {
    const first = harness();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    async function* slow(): AsyncGenerator<CatalogSnapshot> { await gate; yield snap(['old'], 2, true); }
    const older = startBackgroundLoad({ scopeKey: 'k-overlap', isCurrent: () => true, toItems, publish: first.publish, persist: first.persist, readFallback: first.readFallback, stream: slow() });
    const second = harness();
    await startBackgroundLoad({ scopeKey: 'k-overlap', isCurrent: () => true, toItems, publish: second.publish, persist: second.persist, readFallback: second.readFallback, stream: stream([snap(['new'], 2, true)]) });
    release();
    await older;
    expect(second.published).toHaveLength(1);
    expect(first.published).toHaveLength(0);
    expect(first.persist).not.toHaveBeenCalled();
    expect(second.persist).toHaveBeenCalledTimes(1);
  });

  it('stops publishing and persisting once the caller says the scope is no longer current', async () => {
    const h = harness();
    let current = true;
    await startBackgroundLoad({
      scopeKey: 'k-scope', isCurrent: () => current, toItems, publish: (r) => { h.publish(r); current = false; }, persist: h.persist, readFallback: h.readFallback,
      stream: stream([snap(['a'], 2, false), snap(['a', 'b'], 3, true)]),
    });
    expect(h.published).toHaveLength(1);
    expect(h.persist).not.toHaveBeenCalled();
  });

  it('on a later page failure keeps loaded rows, adds cache-only rows, reports the error and never persists', async () => {
    const h = harness();
    h.readFallback.mockResolvedValue([sellable('a'), sellable('cached-only')]);
    await startBackgroundLoad({
      scopeKey: 'k-fail', isCurrent: () => true, toItems, publish: h.publish, persist: h.persist, readFallback: h.readFallback,
      stream: stream([snap(['a'], 2, false)], 1),
    });
    const last = h.published[h.published.length - 1]!;
    expect(last.complete).toBe(false);
    expect(last.loadError).toBeTruthy();
    expect(last.fromCache).toBe(true);
    expect(last.items.map((i) => i.variantId).sort()).toEqual(['a', 'cached-only']);
    expect(h.persist).not.toHaveBeenCalled();
  });

  it('on failure with an empty cache keeps loaded rows and is not marked as from cache', async () => {
    const h = harness();
    await startBackgroundLoad({
      scopeKey: 'k-fail-empty', isCurrent: () => true, toItems, publish: h.publish, persist: h.persist, readFallback: h.readFallback,
      stream: stream([snap(['a'], 2, false)], 1),
    });
    const last = h.published[h.published.length - 1]!;
    expect(last).toMatchObject({ complete: false, fromCache: false });
    expect(last.items.map((i) => i.variantId)).toEqual(['a']);
  });

  it('still reports the catalog complete when the best-effort cache write fails', async () => {
    const h = harness();
    h.persist.mockRejectedValue(new Error('quota'));
    await startBackgroundLoad({
      scopeKey: 'k-quota', isCurrent: () => true, toItems, publish: h.publish, persist: h.persist, readFallback: h.readFallback,
      stream: stream([snap(['a'], 2, true)]),
    });
    expect(h.published[h.published.length - 1]).toMatchObject({ complete: true, loadError: null });
  });

  it('reports a load as in flight until it finishes', async () => {
    const h = harness();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    async function* gated(): AsyncGenerator<CatalogSnapshot> { await gate; yield snap(['a'], 2, true); }
    const run = startBackgroundLoad({ scopeKey: 'k-inflight', isCurrent: () => true, toItems, publish: h.publish, persist: h.persist, readFallback: h.readFallback, stream: gated() });
    expect(isCatalogLoading('k-inflight')).toBe(true);
    release();
    await run;
    expect(isCatalogLoading('k-inflight')).toBe(false);
  });

  it('keeps the rows already on screen when the very first background page fails', async () => {
    const h = harness();
    await startBackgroundLoad({
      scopeKey: 'k-first-fail', isCurrent: () => true, toItems, publish: h.publish, persist: h.persist, readFallback: h.readFallback,
      initialItems: [sellable('page-one-a'), sellable('page-one-b')],
      stream: stream([], 0),
    });
    const last = h.published[h.published.length - 1]!;
    expect(last.items.map((i) => i.variantId)).toEqual(['page-one-a', 'page-one-b']);
    expect(last).toMatchObject({ complete: false });
    expect(last.loadError).toBeTruthy();
  });

});

describe('loadCatalog refresh behavior', () => {
  const scope = { accountId: 'acc', organizationId: 'org', storeId: 'store' } as unknown as Scope;
  const product = (n: number) => ({ id: `p${n}`, name: `Item ${String(n).padStart(3, '0')}`, active: true, variants: [{ id: `v${n}`, productId: `p${n}`, name: 'Default', sku: `S${n}`, priceMinor: 100, trackStock: true }] });
  const apiOf = (pages: number, gate?: Promise<void>) => ({
    posBootstrap: async (_store: string, page?: { cursor?: string }) => {
      const index = page?.cursor ? Number(page.cursor) : 0;
      if (index >= 1 && gate) await gate;
      return { categories: [], products: [product(index * 2), product(index * 2 + 1)], stock: [], nextCursor: index + 1 < pages ? String(index + 1) : null };
    },
  }) as unknown as Api;
  const completeData = (n: number): CatalogResult => ({ items: Array.from({ length: n }, (_, i) => sellable(`old${i}`)), fromCache: false, cachedAt: null, complete: true, loadError: null });

  it('over complete data a refetch loads every page before replacing it, so the grid never shrinks to page one', async () => {
    const published: CatalogResult[] = [];
    const invalidate = vi.fn();
    const result = await loadCatalog(apiOf(4), scope, null, (r) => { published.push(r); }, () => completeData(8), invalidate);
    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(8);
    expect(published).toHaveLength(0);
  });

  it('a refetch that hits an in-flight load is remembered and re-run once that load ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const invalidate = vi.fn();
    const published: CatalogResult[] = [];
    let current: CatalogResult | undefined;
    const publish = (r: CatalogResult) => { published.push(r); current = r; };
    const first = await loadCatalog(apiOf(3, gate), scope, null, publish, () => current, invalidate);
    current = first;
    expect(first.complete).toBe(false);
    expect(isCatalogLoading('acc:org:store')).toBe(true);
    const during = await loadCatalog(apiOf(3, gate), scope, null, publish, () => current, invalidate);
    expect(during).toBe(first);
    expect(invalidate).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(isCatalogLoading('acc:org:store')).toBe(false));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a re-run when nothing refetched during the load', async () => {
    const invalidate = vi.fn();
    let current: CatalogResult | undefined;
    const first = await loadCatalog(apiOf(2), scope, null, (r) => { current = r; }, () => current, invalidate);
    current = first;
    await vi.waitFor(() => expect(isCatalogLoading('acc:org:store')).toBe(false));
    expect(invalidate).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from 'vitest';
import type { Product } from '../../api';
import { streamCatalogPages, type BootstrapPage } from './catalog-loader';

/** Measurement only (no SLO): run with `pnpm --filter @storefront/web bench:catalog`. */
const LATENCY_MS = 40;
const PAGE_SIZE = 100;
const sizes = [1_000, 10_000, 50_000];

const pageOf = (cursor: string | undefined, total: number): BootstrapPage => {
  const start = Number(cursor ?? 0), end = Math.min(start + PAGE_SIZE, total);
  const products = Array.from({ length: end - start }, (_, i) => ({ id: `p${start + i}`, name: `Item ${String(start + i).padStart(6, '0')}`, active: true, variants: [{ id: `v${start + i}` }] }) as unknown as Product);
  return { products, nextCursor: end < total ? String(end) : null };
};

describe.runIf(process.env.BENCH === '1')('catalog warmup benchmark', () => {
  it('reports time to first page vs. time to the full catalog', async () => {
    const rows: Array<Record<string, number | string>> = [];
    for (const total of sizes) {
      const started = performance.now();
      let firstMs = 0, pages = 0, lastCount = 0;
      for await (const snap of streamCatalogPages(async (cursor) => { await new Promise((r) => setTimeout(r, LATENCY_MS)); return pageOf(cursor, total); })) {
        if (pages === 0) firstMs = performance.now() - started;
        pages = snap.pages; lastCount = snap.products.length;
        if (snap.done) expect(lastCount).toBe(total);
      }
      rows.push({ variants: total, pages, 'first page (ms)': Math.round(firstMs), 'full catalog (ms)': Math.round(performance.now() - started), 'simulated latency (ms)': LATENCY_MS });
    }
    console.table(rows);
    expect(rows.every((r) => Number(r['first page (ms)']) < Number(r['full catalog (ms)']) || r.pages === 1)).toBe(true);
  }, 180_000);
});

import { describe, expect, it } from 'vitest';
import { loadDemoProfile } from './profiles';
import type { DemoSeed, DemoSlug } from './profiles/types';
import { demoApi, demoControls } from './service';

const SLUGS = ['toys', 'grocers', 'mall', 'pharmacy', 'electronics'] as const satisfies readonly DemoSlug[];
const NOW = new Date('2026-12-26T09:00:00Z');
const seeds = Object.fromEntries(await Promise.all(SLUGS.map(async (s) => [s, (await loadDemoProfile(s)).build(NOW)] as const))) as Record<(typeof SLUGS)[number], DemoSeed>;
const day = (offset: number) => new Date(NOW.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
const ean13Ok = (c: string) => /^\d{13}$/.test(c) && (10 - ([...c.slice(0, 12)].reduce((n, ch, i) => n + Number(ch) * (i % 2 === 0 ? 1 : 3), 0) % 10)) % 10 === Number(c[12]);

describe.each(SLUGS)('%s demo shop quality', (slug) => {
  const seed = seeds[slug];

  it('gives every product its own valid barcode so scans are never ambiguous', () => {
    const codes = seed.products.flatMap((p) => p.variants).map((v) => v.barcode).filter((c): c is string => !!c);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(ean13Ok(c)).toBe(true);
  });

  it('trades only during store-local opening hours (09:00 to 21:59)', () => {
    const tz = new Map(seed.stores.map((s) => [s.id, s.timezone ?? 'UTC']));
    for (const o of seed.orders) {
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz.get(o.storeId), hour: 'numeric', hourCycle: 'h23' }).format(new Date(o.createdAt)));
      expect(hour).toBeGreaterThanOrEqual(9);
      expect(hour).toBeLessThanOrEqual(21);
    }
  });

  it('has a realistic handful of returns that match their refunds', () => {
    const returned = seed.orders.filter((o) => o.status !== 'completed');
    expect(returned.length / seed.orders.length).toBeGreaterThanOrEqual(0.02);
    expect(returned.length / seed.orders.length).toBeLessThanOrEqual(0.1);
    for (const o of returned) {
      const refund = o.payments.filter((p) => p.amountMinor < 0).reduce((n, p) => n - p.amountMinor, 0);
      const expected = o.lines.reduce((n, l) => n + Math.round(l.totalMinor * (l.returnedQuantity ?? 0) / l.quantity), 0);
      expect(refund).toBe(expected);
      expect(refund).toBeGreaterThan(0);
      for (const l of o.lines) expect(l.returnedQuantity ?? 0).toBeLessThanOrEqual(l.quantity);
      const all = o.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity);
      expect(o.status).toBe(all ? 'returned' : 'partially_returned');
      for (const l of o.lines.filter((x) => (x.returnedQuantity ?? 0) > 0)) { expect(l.serials?.length ?? 0).toBe(0); expect(l.bundleComponents?.length ?? 0).toBe(0); }
    }
  });

  it('reports a believable margin and stock value in the service', async () => {
    sessionStorage.clear();
    await demoControls.loadProfile(slug);
    const store = (await demoApi.me()).stores[0]!;
    const report = await demoApi.reportSummary({ storeId: store.id, from: day(-95), to: day(0) });
    expect(report.grossMarginBps).toBeGreaterThan(500);
    expect(report.grossMarginBps).toBeLessThan(7000);
    const valuation = await demoApi.reportValuation({ storeId: store.id });
    expect(valuation.totalRetailMinor / valuation.totalCostMinor).toBeGreaterThan(1);
    expect(valuation.totalRetailMinor / valuation.totalCostMinor).toBeLessThan(4);
  });
});

describe('checklists only promise what the app does', () => {
  it('grocers: gives a working scale label and the real navigation path', async () => {
    const list = (await loadDemoProfile('grocers')).checklist;
    const code = list.join(' ').match(/\b2\d{12}\b/)?.[0];
    expect(code).toBeTruthy();
    sessionStorage.clear();
    await demoControls.loadProfile('grocers');
    const store = (await demoApi.me()).stores[0]!;
    expect(await demoApi.findVariantByCode(code!, store.id)).toMatchObject({ selectedQuantity: 750 });
    expect(list.join(' ')).toContain('Product tracking');
  });
  it.each(['pharmacy', 'electronics'] as const)('%s: points at Inventory > Product tracking', async (slug) => {
    expect((await loadDemoProfile(slug)).checklist.join(' ')).toContain('Product tracking');
  });
  it('pharmacy: does not claim sales draw from the soonest-expiry batch', async () => {
    expect((await loadDemoProfile('pharmacy')).checklist.join(' ')).not.toMatch(/soonest expiry|draws from the batch/i);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_IDS } from '../seed';
import { demoApi, demoControls } from '../service';
import { electronicsProfile } from './electronics';

const seed = electronicsProfile.build(new Date('2026-12-26T09:00:00Z'));
const luhn = (s: string) => [...s].reverse().reduce((n, ch, i) => { let d = Number(ch); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } return n + d; }, 0) % 10 === 0;

describe('Circuit City Electronics profile', () => {
  it('has the promised 136 orders, deterministic, owned by the demo owner', () => {
    expect(seed.orders).toHaveLength(136);
    expect(electronicsProfile.build(new Date('2026-12-26T23:00:00Z'))).toEqual(seed);
    expect(seed.org.name).toMatch(/\(sample\)$/);
    expect(seed.team[0]).toMatchObject({ id: DEMO_IDS.user, role: 'owner' });
    expect(electronicsProfile.checklist).toHaveLength(3);
    expect(JSON.stringify(seed).length).toBeLessThan(1_500_000);
  });
  it('registers exactly 289 unique IMEI and serial units, all with warranty', () => {
    expect(seed.serialItems).toHaveLength(289);
    expect(new Set(seed.serialItems.map((s) => s.identifier)).size).toBe(289);
    expect(new Set(seed.serialItems.map((s) => s.id)).size).toBe(289);
    for (const s of seed.serialItems) {
      expect(s.warrantyMonths).toBeGreaterThan(0);
      if (s.kind === 'imei') { expect(s.identifier).toMatch(/^\d{15}$/); expect(luhn(s.identifier)).toBe(true); }
    }
    expect(seed.serialItems.some((s) => s.kind === 'imei')).toBe(true);
    expect(seed.serialItems.some((s) => s.kind === 'serial')).toBe(true);
  });
  it('links every sold unit to a real order line, with warranty running from the sale', () => {
    const orders = new Map(seed.orders.map((o) => [o.id, o]));
    const sold = seed.serialItems.filter((s) => s.status === 'sold');
    expect(sold.length).toBeGreaterThanOrEqual(30);
    for (const s of sold) {
      const order = orders.get(s.soldOrderId!)!;
      expect(order.lines.some((l) => l.serials?.some((x) => x.id === s.id))).toBe(true);
      expect(s.soldAt).toBe(order.createdAt);
      expect(Date.parse(s.warrantyExpiresAt!)).toBeGreaterThan(Date.parse(order.createdAt));
    }
    const lineUnits = seed.orders.flatMap((o) => o.lines.flatMap((l) => l.serials ?? []));
    expect(lineUnits).toHaveLength(sold.length);
  });
  it('keeps serial stock consistent with on-hand and sells one bundle of plain accessories', () => {
    const variants = seed.products.flatMap((p) => p.variants);
    for (const v of variants.filter((x) => x.trackingMode === 'serial')) {
      const active = seed.serialItems.filter((s) => s.variantId === v.id && ['in_stock', 'repair', 'returned'].includes(s.status)).length;
      expect(active).toBeLessThanOrEqual(seed.inventory.find((i) => i.variantId === v.id)!.onHand);
      expect(active).toBeGreaterThan(5);
    }
    expect(seed.bundles.length).toBeGreaterThanOrEqual(1);
    const byId = new Map(variants.map((v) => [v.id, v]));
    for (const b of seed.bundles) for (const c of b.components) expect(byId.get(c.variantId)).toMatchObject({ trackStock: true });
    const bundleIds = new Set(seed.bundles.map((b) => b.variantId));
    expect(seed.orders.some((o) => o.lines.some((l) => bundleIds.has(l.variantId)))).toBe(true);
  });
  describe('in the service', () => {
    beforeAll(async () => { sessionStorage.clear(); await demoControls.loadProfile('electronics'); });
    it('finds an in-stock unit by IMEI but not a sold one', async () => {
      const store = (await demoApi.me()).stores[0]!;
      const inStock = seed.serialItems.find((s) => s.kind === 'imei' && s.status === 'in_stock')!;
      const sold = seed.serialItems.find((s) => s.kind === 'imei' && s.status === 'sold')!;
      expect(await demoApi.findVariantByCode(inStock.identifier, store.id)).toMatchObject({ selectedSerialItem: { identifier: inStock.identifier, kind: 'imei' } });
      expect((await demoApi.findVariantByCode(sold.identifier, store.id))?.selectedSerialItem).toBeUndefined();
    });
  });
});

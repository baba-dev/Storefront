import { beforeAll, describe, expect, it } from 'vitest';
import { DEMO_IDS } from '../seed';
import { demoApi, demoControls } from '../service';
import { dayStart, ean13 } from './kit';
import { grocersProfile } from './grocers';

const now = new Date('2026-12-26T09:00:00Z');
const seed = grocersProfile.build(now);
const variants = seed.products.flatMap((p) => p.variants);
const weighted = variants.filter((v) => v.measurementMode === 'weighted');

describe('Green Basket Grocers profile', () => {
  it('has the promised 342 orders, deterministic, owned by the demo owner', () => {
    expect(seed.orders).toHaveLength(342);
    expect(grocersProfile.build(new Date('2026-12-26T20:00:00Z'))).toEqual(seed);
    expect(seed.org.name).toMatch(/\(sample\)$/);
    expect(seed.team[0]).toMatchObject({ id: DEMO_IDS.user, role: 'owner' });
    expect(grocersProfile.checklist).toHaveLength(3);
    expect(JSON.stringify(seed).length).toBeLessThan(1_200_000);
  });
  it('sells at least eight produce items by weight in grams with 50 g steps', () => {
    expect(weighted.length).toBeGreaterThanOrEqual(8);
    for (const v of weighted) expect(v).toMatchObject({ unit: 'kg', quantityScale: 1000, priceBasisQuantity: 1000, quantityStep: 50, barcode: null, trackStock: true });
    expect(new Set(weighted.map((v) => v.scalePlu)).size).toBe(weighted.length);
    for (const v of weighted) expect(v.scalePlu).toMatch(/^\d{5}$/);
    const weightedIds = new Set(weighted.map((v) => v.id));
    const lines = seed.orders.flatMap((o) => o.lines).filter((l) => weightedIds.has(l.variantId));
    expect(lines.length).toBeGreaterThan(100);
    for (const l of lines) expect(l.quantity % 50).toBe(0);
  });
  it('has exactly 11 expiry batches, all on packaged perishables, due within 40 days', () => {
    expect(seed.inventoryBatches).toHaveLength(11);
    const byId = new Map(variants.map((v) => [v.id, v]));
    for (const b of seed.inventoryBatches) {
      const v = byId.get(b.variantId)!;
      expect(v.batchTracking).toBe(true);
      expect(v.measurementMode ?? 'unit').toBe('unit');
      expect(b.status).toBe('active');
      const days = (Date.parse(b.expiryAt!) - dayStart(now)) / 86_400_000;
      expect(days).toBeGreaterThanOrEqual(2);
      expect(days).toBeLessThanOrEqual(40);
    }
    for (const v of variants.filter((x) => x.batchTracking)) {
      const assigned = seed.inventoryBatches.filter((b) => b.variantId === v.id).reduce((n, b) => n + b.quantity, 0);
      const onHand = seed.inventory.find((i) => i.variantId === v.id)!.onHand;
      expect(assigned).toBeLessThanOrEqual(onHand);
      expect(assigned).toBeGreaterThan(0);
    }
  });
  describe('in the service', () => {
    beforeAll(async () => { sessionStorage.clear(); await demoControls.loadProfile('grocers'); });
    it('resolves a scale label for 750 g of a weighted item', async () => {
      const v = weighted[0]!;
      const code = ean13(`20${v.scalePlu}${String(750).padStart(5, '0')}`);
      const store = (await demoApi.me()).stores[0]!;
      const hit = await demoApi.findVariantByCode(code, store.id);
      expect(hit).toMatchObject({ id: v.id, selectedQuantity: 750 });
    });
    it('sells 750 g of a weighted item at the per-kg price', async () => {
      const v = weighted[0]!;
      const register = (await demoApi.listRegisters())[0]!;
      const session = await demoApi.openSession({ registerId: register.id, openingCashMinor: 0 });
      const receipt = await demoApi.checkout({ registerSessionId: session.id, idempotencyKey: crypto.randomUUID(), lines: [{ variantId: v.id, quantity: 750 }], tender: { method: 'cash', amountMinor: 1_000_000 } });
      expect(receipt.order.totalMinor).toBe(Math.round(v.priceMinor * 0.75) + receipt.order.taxMinor);
      expect(receipt.order.status).toBe('completed');
    });
  });
});

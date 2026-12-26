import { describe, expect, it } from 'vitest';
import type { Customer, Product, Register, Store } from '../../types';
import { generateOrders } from './orders';
import { mulberry32 } from './rng';

const now = new Date('2026-12-26T12:00:00Z');
const stores: Store[] = [
  { id: 's1', name: 'Alpha', code: 'ALPHA', active: true, timezone: 'Asia/Kolkata' },
  { id: 's2', name: 'Beta', code: 'BETA', active: true, timezone: 'Asia/Kolkata' },
];
const registers: Register[] = [{ id: 'r1', storeId: 's1', name: 'One', active: true }, { id: 'r2', storeId: 's2', name: 'Two', active: true }];
const mk = (n: number, price: number, extra: object = {}) => ({ id: `v${n}`, productId: `p${n}`, name: 'Default', sku: `SKU${n}`, barcode: null, priceMinor: price, costMinor: Math.round(price / 2), currency: 'INR', taxRateBps: 1200, trackStock: true, ...extra });
const products: Product[] = [1, 2, 3].map((n) => ({ id: `p${n}`, name: `Thing ${n}`, active: true, variants: [mk(n, n * 10000)] }));
const customers: Customer[] = [{ id: 'c1', name: 'Asha', createdAt: '2026-01-01T00:00:00Z' }];
const base = (over: Partial<Parameters<typeof generateOrders>[0]> = {}) => ({
  rng: mulberry32(42), now, count: 50, days: 90, stores, registers, products, customers, cashiers: ['Kabir'], orgCurrency: 'INR',
  tenderMix: [[['cash'], 1]] as [('cash' | 'external_card' | 'manual_upi')[], number][],
  basket: (r: ReturnType<typeof mulberry32>) => [{ variantId: r.pick(['v1', 'v2', 'v3']), quantity: r.int(1, 3) }],
  ...over,
});

describe('generateOrders', () => {
  it('returns exactly count orders, deterministic for the same seed', () => {
    const a = generateOrders(base()), b = generateOrders(base());
    expect(a).toHaveLength(50);
    expect(b).toEqual(a);
  });
  it('keeps createdAt within the window, newest first', () => {
    const orders = generateOrders(base());
    const t = orders.map((o) => Date.parse(o.createdAt));
    for (const x of t) { expect(x).toBeLessThanOrEqual(now.getTime()); expect(x).toBeGreaterThanOrEqual(now.getTime() - 90 * 86400000); }
    expect(t).toEqual([...t].sort((x, y) => y - x));
  });
  it('has consistent money and unique ids and numbers', () => {
    const orders = generateOrders(base());
    for (const o of orders) {
      expect(o.payments.reduce((n, p) => n + p.amountMinor - (p.changeMinor ?? 0), 0)).toBe(o.totalMinor);
      expect(o.lines.reduce((n, l) => n + l.totalMinor, 0)).toBe(o.totalMinor);
      expect(o.status).toBe('completed');
    }
    expect(new Set(orders.map((o) => o.id)).size).toBe(50);
    expect(new Set(orders.map((o) => o.number)).size).toBe(50);
  });
  it('uses two tenders that sum to the total when the mix is a split', () => {
    const orders = generateOrders(base({ tenderMix: [[['cash', 'manual_upi'], 1]] }));
    for (const o of orders) {
      expect(o.payments).toHaveLength(2);
      expect(o.payments.reduce((n, p) => n + p.amountMinor - (p.changeMinor ?? 0), 0)).toBe(o.totalMinor);
    }
  });
  it('spreads orders over every store', () => {
    const orders = generateOrders(base({ count: 200 }));
    expect(new Set(orders.map((o) => o.storeId))).toEqual(new Set(['s1', 's2']));
  });
  it('hands the order\'s store to the basket so shops can sell different ranges', () => {
    const orders = generateOrders(base({ count: 60, basket: (_r, store) => [{ variantId: store.id === 's1' ? 'v1' : 'v2', quantity: 1 }] }));
    for (const o of orders) expect(o.lines.map((l) => l.variantId)).toEqual([o.storeId === 's1' ? 'v1' : 'v2']);
  });
  it('snapshots serial units on the line with warranty counted from the sale date', () => {
    const serialItems = [{ id: 'sn1', storeId: 's1', variantId: 'v1', kind: 'imei' as const, identifier: '350000000000008', status: 'in_stock' as const, warrantyMonths: 12, note: null, receivedAt: '2026-01-01T00:00:00Z', soldOrderId: null, soldAt: null, warrantyExpiresAt: null }];
    const [order] = generateOrders(base({ count: 1, serialItems, basket: () => [{ variantId: 'v1', quantity: 1, serialItemIds: ['sn1'] }] }));
    const unit = order!.lines[0]!.serials![0]!;
    expect(unit).toMatchObject({ id: 'sn1', identifier: '350000000000008', kind: 'imei', status: 'sold' });
    expect(Date.parse(unit.warrantyExpiresAt!)).toBe(Date.parse(order!.createdAt) + 12 * 30 * 86_400_000);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDemoShopOrders, saveDemoShopOrder, type DemoShopOrder } from '../../lib/demo-shop-orders';
import type { Order } from '../types';
import { createDemoShopAdmin, type DemoShopAdminHost } from './shop-admin';

type Move = { variantId: string; delta: number; reason: string; ref: string; cost?: { unitCostMinor: number; costDeltaMinor: number } };

function makeHost(over: Partial<DemoShopAdminHost> = {}, onHand: Record<string, number> = { 'v-car': 10, 'v-dino': 10 }) {
  const stock = new Map(Object.entries(onHand));
  const moves: Move[] = [];
  const sales: { order: Order; cogs: { total: number; items: Record<string, number> } }[] = [];
  let seq = 0;
  const known: Record<string, { variantId: string; trackStock: boolean }> = {
    'BLD-CAR': { variantId: 'v-car', trackStock: true }, 'PLS-DNO': { variantId: 'v-dino', trackStock: true }, 'SVC-WRAP': { variantId: 'v-wrap', trackStock: false },
  };
  const host: DemoShopAdminHost = {
    outlet: () => 'toys',
    variantBySku: (sku) => known[sku] ?? null,
    onHand: (v) => stock.get(v) ?? 0,
    moveStock: (variantId, delta, reason, ref, cost) => {
      stock.set(variantId, (stock.get(variantId) ?? 0) + delta);
      moves.push({ variantId, delta, reason, ref, ...(cost ? { cost } : {}) });
      return cost ?? { unitCostMinor: 1000, costDeltaMinor: delta * 1000 };
    },
    costOf: (_v, q) => q * 500,
    addSale: (order, cogs) => { sales.push({ order, cogs }); },
    nextOrderNumber: () => `26-27-TINKER-${String(++seq).padStart(5, '0')}`,
    newId: () => crypto.randomUUID(),
    currency: () => 'INR', storeId: () => 'store-1',
    reserved: {}, idem: {}, audit: vi.fn(),
    ...over,
  };
  return { host, stock, moves, sales, admin: createDemoShopAdmin(host) };
}

let counter = 0;
function shopOrder(over: Partial<DemoShopOrder> = {}): DemoShopOrder {
  const n = ++counter, now = Date.now() + n;
  return {
    code: `DEMO-T${n}`, statusToken: 'demo-token', idempotencyKey: `key-${n}`, slug: 'toys', createdAt: now, updatedAt: now,
    status: 'new', paymentState: 'awaiting', paymentPreference: 'upi', fulfilment: 'delivery',
    customerName: 'Asha Demo', customerPhone: '9000000000', customerEmail: null, address: { line1: '1 Test Lane', city: 'Mumbai', pincode: '400001' },
    items: [{ sku: 'BLD-CAR', name: 'Mini brick car', quantity: 2, unitPriceMinor: 39900, lineTotalMinor: 79800, taxMode: 'inclusive', taxRateBps: 1200, taxMinor: 8550, taxableMinor: 71250 }],
    subtotalMinor: 79800, deliveryFeeMinor: 4900, totalMinor: 84700, saleOrderId: null, cancelReason: null, ...over,
  };
}
const put = (o: Partial<DemoShopOrder> = {}) => { const order = shopOrder(o); saveDemoShopOrder(order); return order; };
const key = () => crypto.randomUUID();

beforeEach(() => { localStorage.clear(); clearDemoShopOrders(); });

describe('reserving stock for demo shop orders', () => {
  it('takes stock once per open order, however often it syncs', () => {
    const { admin, moves, stock } = makeHost();
    const o = put();
    admin.syncReservations(); admin.syncReservations();
    expect(moves).toEqual([{ variantId: 'v-car', delta: -2, reason: 'shop_reserve', ref: o.code }]);
    expect(stock.get('v-car')).toBe(8);
  });

  it('skips untracked and unknown items but still lists them', async () => {
    const { admin, moves } = makeHost();
    const o = put({ items: [
      { sku: 'SVC-WRAP', name: 'Gift wrapping', quantity: 1, unitPriceMinor: 4900, lineTotalMinor: 4900, taxMode: 'inclusive', taxRateBps: 1800, taxMinor: 748, taxableMinor: 4152 },
      { sku: 'NOPE', name: 'Mystery', quantity: 1, unitPriceMinor: 100, lineTotalMinor: 100, taxMode: 'inclusive', taxRateBps: 0, taxMinor: 0, taxableMinor: 100 },
    ] });
    admin.syncReservations();
    expect(moves).toEqual([]);
    expect((await admin.getOrder(o.code)).items.map((i) => i.name)).toEqual(['Gift wrapping', 'Mystery']);
  });

  it('never takes more than is on the shelf, and gives back exactly what it took', async () => {
    const { admin, stock, moves } = makeHost({}, { 'v-car': 1 });
    const o = put({ items: [{ sku: 'BLD-CAR', name: 'Mini brick car', quantity: 3, unitPriceMinor: 39900, lineTotalMinor: 119700, taxMode: 'inclusive', taxRateBps: 1200, taxMinor: 12825, taxableMinor: 106875 }] });
    admin.syncReservations();
    expect(stock.get('v-car')).toBe(0);
    expect(moves.map((m) => m.delta)).toEqual([-1]);
    await admin.cancel(o.code, 'Customer changed their mind');
    admin.syncReservations();
    expect(stock.get('v-car')).toBe(1);
  });

  it('does nothing for an outlet that has no shop', () => {
    const { admin, moves } = makeHost({ outlet: () => 'classic' });
    put();
    admin.syncReservations();
    expect(moves).toEqual([]);
  });
});

describe('cancelling', () => {
  it('releases the reservation once and keeps the reason', async () => {
    const { admin, moves, stock } = makeHost();
    const o = put();
    admin.syncReservations();
    const cancelled = await admin.cancel(o.code, 'Out of stock');
    expect(cancelled).toMatchObject({ code: o.code, status: 'cancelled' });
    admin.syncReservations(); admin.syncReservations();
    expect(moves.map((m) => [m.reason, m.delta])).toEqual([['shop_reserve', -2], ['shop_release', 2]]);
    expect(moves[1]!.cost).toEqual({ unitCostMinor: 1000, costDeltaMinor: 2000 }); // the exact cost the reservation took out
    expect(stock.get('v-car')).toBe(10);
    // Cancelling again answers with the cancelled order and changes nothing, like the live server.
    expect(await admin.cancel(o.code, 'Again')).toMatchObject({ status: 'cancelled' });
    admin.syncReservations();
    expect(moves).toHaveLength(2);
  });

  it('refuses once payment is confirmed', async () => {
    const { admin } = makeHost();
    const o = put();
    await admin.confirmPayment(o.code, { idempotencyKey: key(), method: 'cash' });
    await expect(admin.cancel(o.code, 'Too late')).rejects.toMatchObject({ status: 409, code: 'ALREADY_PAID' });
  });

  it('is not found for an unknown order', async () => {
    const { admin } = makeHost();
    await expect(admin.cancel('DEMO-NOPE', 'x')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('confirming payment', () => {
  it('creates exactly one sale, however it is retried, and does not move stock again', async () => {
    const { admin, sales, moves, stock } = makeHost();
    const o = put();
    admin.syncReservations();
    const k = key();
    const first = await admin.confirmPayment(o.code, { idempotencyKey: k, method: 'manual_upi', reference: 'UTR123' });
    const again = await admin.confirmPayment(o.code, { idempotencyKey: k, method: 'manual_upi', reference: 'UTR123' });
    expect(again.orderId).toBe(first.orderId);
    expect(first).toMatchObject({ status: 'confirmed', paymentState: 'confirmed' });
    expect(first.orderId).toBeTruthy();
    expect(sales).toHaveLength(1);
    expect(moves).toHaveLength(1); // only the reservation
    expect(stock.get('v-car')).toBe(8);
    admin.syncReservations();
    expect(moves).toHaveLength(1);

    const { order, cogs } = sales[0]!;
    expect(order).toMatchObject({
      id: first.orderId, number: '26-27-TINKER-00001', storeId: 'store-1', status: 'completed', currency: 'INR',
      subtotalMinor: 79800 + 4900, taxMinor: 8550, totalMinor: 84700, discountMinor: 0, customerName: 'Asha Demo',
    });
    expect(order.lines.map((l) => [l.variantId, l.name, l.quantity, l.totalMinor, l.taxMode])).toEqual([['v-car', 'Mini brick car', 2, 79800, 'inclusive'], ['', 'Delivery', 1, 4900, 'exclusive']]);
    expect(order.lines[0]).toMatchObject({ sku: 'BLD-CAR', unitPriceMinor: 39900, taxMinor: 8550, taxableMinor: 71250, returnedQuantity: 0 });
    expect(order.payments).toMatchObject([{ method: 'manual_upi', amountMinor: 84700, reference: 'UTR123' }]);
    expect(cogs.total).toBe(2000); // what the reservation took out of stock; delivery costs nothing
    expect(Object.values(cogs.items).reduce((a, b) => a + b, 0)).toBe(2000);
  });

  it('refuses a second confirmation under a new key and names the sale that exists', async () => {
    const { admin } = makeHost();
    const o = put();
    const first = await admin.confirmPayment(o.code, { idempotencyKey: key(), method: 'cash' });
    await expect(admin.confirmPayment(o.code, { idempotencyKey: key(), method: 'cash' })).rejects.toMatchObject({ status: 409, code: 'ALREADY_PAID', details: [first.orderId] });
  });

  it('refuses a key that was used for a different payment', async () => {
    const { admin } = makeHost();
    const a = put(), b = put();
    const k = key();
    await admin.confirmPayment(a.code, { idempotencyKey: k, method: 'cash' });
    await expect(admin.confirmPayment(b.code, { idempotencyKey: k, method: 'cash' })).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_IDEMPOTENCY_CONFLICT' });
  });

  it('refuses a cancelled order', async () => {
    const { admin, sales } = makeHost();
    const o = put();
    await admin.cancel(o.code, 'Cancelled');
    await expect(admin.confirmPayment(o.code, { idempotencyKey: key(), method: 'cash' })).rejects.toMatchObject({ status: 409, code: 'ORDER_CANCELLED' });
    expect(sales).toHaveLength(0);
  });

  it('is not found for an unknown order', async () => {
    const { admin } = makeHost();
    await expect(admin.confirmPayment('DEMO-NOPE', { idempotencyKey: key(), method: 'cash' })).rejects.toMatchObject({ status: 404 });
  });

  it('charges no delivery line for a pickup order and leaves an unresolvable item on a synthetic variant', async () => {
    const { admin, sales } = makeHost();
    const o = put({ fulfilment: 'pickup', paymentPreference: 'pickup', address: null, deliveryFeeMinor: 0, totalMinor: 100, subtotalMinor: 100,
      items: [{ sku: 'NOPE', name: 'Mystery', quantity: 1, unitPriceMinor: 100, lineTotalMinor: 100, taxMode: 'inclusive', taxRateBps: 0, taxMinor: 0, taxableMinor: 100 }] });
    await admin.confirmPayment(o.code, { idempotencyKey: key(), method: 'cash' });
    const lines = sales[0]!.order.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.variantId).toBe('sku:NOPE');
  });
});

describe('moving an order along', () => {
  it('follows the same path as the live server for delivery and for pickup', async () => {
    const { admin } = makeHost();
    const d = put({ fulfilment: 'delivery' }), p = put({ fulfilment: 'pickup', paymentPreference: 'pickup', address: null });
    await expect(admin.setStatus(d.code, 'packed')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS_TRANSITION' });
    for (const s of ['confirmed', 'packed', 'shipped', 'completed'] as const) expect(await admin.setStatus(d.code, s)).toMatchObject({ status: s });
    await expect(admin.setStatus(d.code, 'ready')).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
    for (const s of ['confirmed', 'packed', 'ready', 'completed'] as const) expect(await admin.setStatus(p.code, s)).toMatchObject({ status: s });
    await expect(admin.setStatus(p.code, 'shipped')).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
    await expect(admin.setStatus('DEMO-NOPE', 'confirmed')).rejects.toMatchObject({ status: 404 });
  });

  it('does not move a cancelled order', async () => {
    const { admin } = makeHost();
    const o = put();
    await admin.cancel(o.code, 'x');
    await expect(admin.setStatus(o.code, 'confirmed')).rejects.toMatchObject({ code: 'INVALID_STATUS_TRANSITION' });
  });
});

describe('listing orders', () => {
  it('lists newest first, filters by status, pages with a cursor and uses seconds', async () => {
    const { admin } = makeHost();
    const a = put(), b = put(), c = put();
    await admin.setStatus(b.code, 'confirmed');
    const all = await admin.listOrders({ limit: 2 });
    expect(all.data.map((o) => o.code)).toEqual([c.code, b.code]);
    expect(all.page.cursor).not.toBeNull();
    const rest = await admin.listOrders({ limit: 2, cursor: all.page.cursor });
    expect(rest.data.map((o) => o.code)).toEqual([a.code]);
    expect(rest.page.cursor).toBeNull();
    expect((await admin.listOrders({ status: 'confirmed' })).data.map((o) => o.code)).toEqual([b.code]);
    const row = all.data[0]!;
    expect(row).toMatchObject({ id: c.code, code: c.code, status: 'new', paymentState: 'awaiting', paymentPreference: 'upi', fulfilment: 'delivery', currency: 'INR', orderId: null, totalMinor: 84700 });
    expect(row.createdAt).toBe(Math.floor(c.createdAt / 1000));
  });

  it('lists nothing for a corrupt store or an outlet without a shop', async () => {
    localStorage.setItem('shop-demo-orders:v1:toys', '{not json');
    expect((await makeHost().admin.listOrders()).data).toEqual([]);
    put();
    expect((await makeHost({ outlet: () => 'classic' }).admin.listOrders()).data).toEqual([]);
  });
});

describe('shop settings in the demo', () => {
  it('shows fixed demo values and refuses to save', async () => {
    const { admin } = makeHost();
    const s = await admin.getSettings();
    expect(s).toMatchObject({ enabled: true, storeId: 'store-1', pickupEnabled: true, codEnabled: true });
    expect(`${s.contactText} ${s.policyText}`).toMatch(/demo/i);
    await expect(admin.saveSettings({ ...s })).rejects.toMatchObject({ status: 403, code: 'DEMO_READ_ONLY' });
  });
});

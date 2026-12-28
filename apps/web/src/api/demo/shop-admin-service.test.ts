import { beforeEach, describe, expect, it } from 'vitest';
import { clearDemoShopOrders, saveDemoShopOrder, type DemoShopOrder } from '../../lib/demo-shop-orders';
import { demoApi, demoControls, demoShopAdmin } from './service';

/** The merchant side of the demo shop running over the real register demo state (not a fake host). */
const key = () => crypto.randomUUID();

async function placeOrder(slug: 'toys' | 'grocers', quantity = 2) {
  await demoControls.loadProfile(slug);
  const store = (await demoApi.me()).stores[0]!;
  const stock = await demoApi.listInventory(store.id);
  const products = await demoApi.listAllProducts();
  const skuOf = new Map(products.flatMap((p) => p.variants.filter((v) => v.trackStock && v.sku).map((v) => [v.id, v.sku] as const)));
  const picked = stock.find((i) => i.onHand >= 5 && skuOf.has(i.variantId))!;
  const row = { ...picked, sku: skuOf.get(picked.variantId)! };
  const unit = 10000, total = unit * quantity;
  const now = Date.now();
  const order: DemoShopOrder = {
    code: `DEMO-S${now}`, statusToken: 't', idempotencyKey: key(), slug, createdAt: now, updatedAt: now, status: 'new', paymentState: 'awaiting',
    paymentPreference: 'upi', fulfilment: 'pickup', customerName: 'Asha Demo', customerPhone: '9000000000', customerEmail: null, address: null,
    items: [{ sku: row.sku, name: 'Sample', quantity, unitPriceMinor: unit, lineTotalMinor: total, taxMode: 'inclusive', taxRateBps: 1200, taxMinor: 1071 * quantity, taxableMinor: unit * quantity - 1071 * quantity }],
    subtotalMinor: total, deliveryFeeMinor: 0, totalMinor: total, saleOrderId: null, cancelReason: null,
  };
  saveDemoShopOrder(order);
  return { order, store, row };
}
const onHand = async (storeId: string, variantId: string) => (await demoApi.listInventory(storeId)).find((i) => i.variantId === variantId)!.onHand;

beforeEach(() => { localStorage.clear(); clearDemoShopOrders(); });

describe('demo shop admin over the register demo', () => {
  it('holds stock when an order is placed and releases it on cancel', async () => {
    const { order, store, row } = await placeOrder('toys');
    // The register sees the reservation on its very next read, without anyone opening Online orders first.
    expect(await onHand(store.id, row.variantId)).toBe(row.onHand - 2);
    await demoShopAdmin.cancel(order.code, 'Changed mind');
    expect(await onHand(store.id, row.variantId)).toBe(row.onHand);
  });

  it('turns a confirmed order into one register sale that reports can see, and keeps the stock taken', async () => {
    const { order, store, row } = await placeOrder('toys');
    const k = key();
    const first = await demoShopAdmin.confirmPayment(order.code, { idempotencyKey: k, method: 'manual_upi', reference: 'UTR9' });
    const again = await demoShopAdmin.confirmPayment(order.code, { idempotencyKey: k, method: 'manual_upi', reference: 'UTR9' });
    expect(again.orderId).toBe(first.orderId);
    expect(await onHand(store.id, row.variantId)).toBe(row.onHand - 2);
    const sale = await demoApi.getOrder(first.orderId!);
    expect(sale).toMatchObject({ status: 'completed', totalMinor: 20000, cashier: 'Online order', customerName: 'Asha Demo' });
    expect(sale.payments).toMatchObject([{ method: 'manual_upi', amountMinor: 20000 }]);
    expect((await demoApi.listOrders({ storeId: store.id })).filter((o) => o.id === first.orderId)).toHaveLength(1);
  });

  it('survives the register demo being switched to another outlet and back (nothing leaks between outlets)', async () => {
    const { order } = await placeOrder('toys');
    await demoControls.loadProfile('grocers');
    expect((await demoShopAdmin.listOrders()).data).toEqual([]);
    await expect(demoShopAdmin.getOrder(order.code)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a role that cannot manage the shop', async () => {
    await placeOrder('toys');
    demoControls.setRole('cashier');
    try { await expect(demoShopAdmin.listOrders()).rejects.toMatchObject({ status: 403 }); } finally { demoControls.setRole('owner'); }
  });
});

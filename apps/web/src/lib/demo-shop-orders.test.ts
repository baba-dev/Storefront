import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEMO_ORDER_CAP, DEMO_ORDER_TTL_MS, DEMO_SHOP_SLUGS, clearDemoShopOrders, getDemoShopOrder, isDemoShopSlug, listDemoShopOrders,
  saveDemoShopOrder, subscribeDemoShopOrders, type DemoShopOrder, type DemoShopSlug,
} from './demo-shop-orders';

function order(code: string, slug: DemoShopSlug = 'toys', over: Partial<DemoShopOrder> = {}): DemoShopOrder {
  const now = Date.now();
  return {
    code, statusToken: 'demo-token', idempotencyKey: `key-${code}`, slug, createdAt: now, updatedAt: now,
    status: 'new', paymentState: 'awaiting', paymentPreference: 'upi', fulfilment: 'pickup',
    customerName: 'Asha Demo', customerPhone: '9000000000', customerEmail: null, address: null,
    items: [{ sku: 'BLD-CAR', name: 'Mini brick car', quantity: 1, unitPriceMinor: 39900, lineTotalMinor: 39900, taxMode: 'inclusive', taxRateBps: 1200, taxMinor: 4275, taxableMinor: 35625 }],
    subtotalMinor: 39900, deliveryFeeMinor: 0, totalMinor: 39900, saleOrderId: null, cancelReason: null, ...over,
  };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-28T10:00:00Z')); localStorage.clear(); clearDemoShopOrders(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('demo shop order store', () => {
  it('knows the five outlets', () => {
    expect([...DEMO_SHOP_SLUGS]).toEqual(['toys', 'grocers', 'mall', 'pharmacy', 'electronics']);
    expect(isDemoShopSlug('mall')).toBe(true);
    expect(isDemoShopSlug('classic')).toBe(false);
  });

  it('saves and lists newest first per outlet', () => {
    saveDemoShopOrder(order('DEMO-A'));
    vi.advanceTimersByTime(1000);
    saveDemoShopOrder(order('DEMO-B'));
    saveDemoShopOrder(order('DEMO-G', 'grocers'));
    expect(listDemoShopOrders('toys').map((o) => o.code)).toEqual(['DEMO-B', 'DEMO-A']);
    expect(listDemoShopOrders('grocers').map((o) => o.code)).toEqual(['DEMO-G']);
    expect(getDemoShopOrder('toys', 'DEMO-A')?.code).toBe('DEMO-A');
    expect(getDemoShopOrder('toys', 'DEMO-G')).toBeNull();
  });

  it('replaces an order saved again under the same code', () => {
    saveDemoShopOrder(order('DEMO-A'));
    saveDemoShopOrder(order('DEMO-A', 'toys', { status: 'cancelled', cancelReason: 'No stock' }));
    const all = listDemoShopOrders('toys');
    expect(all).toHaveLength(1);
    expect(all[0]?.status).toBe('cancelled');
  });

  it('drops orders older than 24 hours', () => {
    saveDemoShopOrder(order('DEMO-OLD'));
    vi.advanceTimersByTime(DEMO_ORDER_TTL_MS + 1000);
    expect(listDemoShopOrders('toys')).toEqual([]);
    expect(getDemoShopOrder('toys', 'DEMO-OLD')).toBeNull();
  });

  it('keeps only the newest 50', () => {
    for (let i = 0; i < DEMO_ORDER_CAP + 1; i++) { saveDemoShopOrder(order(`DEMO-${i}`)); vi.advanceTimersByTime(1000); }
    const all = listDemoShopOrders('toys');
    expect(all).toHaveLength(DEMO_ORDER_CAP);
    expect(all.some((o) => o.code === 'DEMO-0')).toBe(false);
    expect(all[0]?.code).toBe(`DEMO-${DEMO_ORDER_CAP}`);
  });

  it('clears one outlet or all of them', () => {
    saveDemoShopOrder(order('DEMO-A'));
    saveDemoShopOrder(order('DEMO-G', 'grocers'));
    clearDemoShopOrders('toys');
    expect(listDemoShopOrders('toys')).toEqual([]);
    expect(listDemoShopOrders('grocers')).toHaveLength(1);
    clearDemoShopOrders();
    expect(listDemoShopOrders('grocers')).toEqual([]);
  });

  it('notifies subscribers on a local save and on a storage event, and stops after unsubscribe', () => {
    const cb = vi.fn();
    const off = subscribeDemoShopOrders('toys', cb);
    saveDemoShopOrder(order('DEMO-A'));
    expect(cb).toHaveBeenCalledTimes(1);
    saveDemoShopOrder(order('DEMO-G', 'grocers'));
    expect(cb).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: 'shop-demo-orders:v1:toys' }));
    expect(cb).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new StorageEvent('storage', { key: 'shop-demo-orders:v1:grocers' }));
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    saveDemoShopOrder(order('DEMO-B'));
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('survives blocked storage by keeping orders in memory', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => saveDemoShopOrder(order('DEMO-A'))).not.toThrow();
    expect(listDemoShopOrders('toys').map((o) => o.code)).toEqual(['DEMO-A']);
  });

  it('does not bring back orders that another tab cleared', () => {
    saveDemoShopOrder(order('DEMO-A'));
    localStorage.removeItem('shop-demo-orders:v1:toys');
    expect(listDemoShopOrders('toys')).toEqual([]);
  });

  it('keeps orders in memory when only writing fails', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    saveDemoShopOrder(order('DEMO-A'));
    expect(listDemoShopOrders('toys').map((o) => o.code)).toEqual(['DEMO-A']);
  });

  it('survives corrupt json and recovers on the next save', () => {
    localStorage.setItem('shop-demo-orders:v1:toys', '{not json');
    expect(listDemoShopOrders('toys')).toEqual([]);
    saveDemoShopOrder(order('DEMO-A'));
    expect(listDemoShopOrders('toys')).toHaveLength(1);
  });

  it('ignores stored entries that are not orders', () => {
    localStorage.setItem('shop-demo-orders:v1:toys', JSON.stringify([{ nope: true }, null, 5]));
    expect(listDemoShopOrders('toys')).toEqual([]);
  });
});

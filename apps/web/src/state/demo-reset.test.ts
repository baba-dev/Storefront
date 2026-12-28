import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { demoApi, demoControls } from '../api/demo/service';
import { DEMO_ACCOUNT_ID, holdCart, loadCurrentCart, listHeldCarts, saveCurrentCart } from '../lib/offline-db';
import { useCart } from './cart';
import { clearDemoLocalState, forgetConfirmedDemoShopOrders, forgetDemoShopOrders, resetDemoShop } from './demo-reset';
import { listDemoShopOrders, saveDemoShopOrder, type DemoShopOrder } from '../lib/demo-shop-orders';
import { setDemoOutlet } from './demo-outlet';

const scope = { accountId: DEMO_ACCOUNT_ID, organizationId: 'o', storeId: 's', registerId: 'r' };

beforeEach(async () => { sessionStorage.clear(); useCart.getState().clear(); await demoControls.loadProfile('classic'); });

describe('demo local state', () => {
  it('clearDemoLocalState drops the saved cart, held carts and the in-memory cart', async () => {
    await saveCurrentCart(scope, { lines: [1] });
    await holdCart(scope, 'h1', 'Held', { lines: [2] });
    useCart.getState().add({ variantId: 'v', name: 'X', sku: 'X', unitPriceMinor: 100, taxRateBps: 0, trackStock: true });
    await clearDemoLocalState();
    expect(await loadCurrentCart(scope)).toBeNull();
    expect(await listHeldCarts(scope)).toHaveLength(0);
    expect(useCart.getState().lines).toHaveLength(0);
  });

  it('resetDemoShop re-seeds the shop, clears an outage, wipes local drafts and refreshes the user', async () => {
    await saveCurrentCart(scope, { lines: [1] });
    demoControls.setRole('cashier');
    demoControls.setOutage(true);
    const refresh = vi.fn(async () => {});
    const queryClient = new QueryClient();
    await resetDemoShop({ queryClient, refresh });
    expect(demoControls.isOutage()).toBe(false);
    expect(demoControls.getRole()).toBe('owner');
    expect(await loadCurrentCart(scope)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((await demoApi.me()).role).toBe('owner');
  });
});

const shopOrder = (slug: DemoShopOrder['slug']): DemoShopOrder => ({
  code: `DEMO-${slug}`, statusToken: 't', idempotencyKey: `k-${slug}`, slug, createdAt: Date.now(), updatedAt: Date.now(), status: 'new', paymentState: 'awaiting',
  paymentPreference: 'upi', fulfilment: 'pickup', customerName: 'A', customerPhone: '9', customerEmail: null, address: null, items: [],
  subtotalMinor: 0, deliveryFeeMinor: 0, totalMinor: 0, saleOrderId: null, cancelReason: null,
});

describe('demo shop orders and the demo lifecycle', () => {
  beforeEach(() => { localStorage.clear(); setDemoOutlet(null); });
  it('forgetDemoShopOrders clears only the active outlet, and nothing for the classic demo', async () => {
    saveDemoShopOrder(shopOrder('toys')); saveDemoShopOrder(shopOrder('grocers'));
    setDemoOutlet('classic');
    await forgetDemoShopOrders();
    expect(listDemoShopOrders('toys')).toHaveLength(1);
    setDemoOutlet('toys');
    await forgetDemoShopOrders();
    expect(listDemoShopOrders('toys')).toHaveLength(0);
    expect(listDemoShopOrders('grocers')).toHaveLength(1);
  });
  it('starting an outlet afresh keeps its open and cancelled shop orders but drops the confirmed ones, whose sale is gone with the old sandbox', async () => {
    setDemoOutlet('toys');
    const open = { ...shopOrder('toys'), code: 'DEMO-open' };
    const cancelled = { ...shopOrder('toys'), code: 'DEMO-cancelled', status: 'cancelled' as const };
    const confirmed = { ...shopOrder('toys'), code: 'DEMO-confirmed', paymentState: 'confirmed' as const, saleOrderId: 'sale-1' };
    for (const o of [open, cancelled, confirmed]) saveDemoShopOrder(o);
    saveDemoShopOrder(shopOrder('grocers'));
    await forgetConfirmedDemoShopOrders();
    expect(listDemoShopOrders('toys').map((o) => o.code).sort()).toEqual(['DEMO-cancelled', 'DEMO-open']);
    expect(listDemoShopOrders('grocers')).toHaveLength(1);
  });
  it('resetDemoShop forgets the outlet\'s shop orders so no order points at a sale the reset removed', async () => {
    await demoControls.loadProfile('toys');
    setDemoOutlet('toys');
    saveDemoShopOrder(shopOrder('toys'));
    await resetDemoShop({ queryClient: new QueryClient(), refresh: async () => {} });
    expect(listDemoShopOrders('toys')).toHaveLength(0);
  });
});

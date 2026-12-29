import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveDemoShopOrder, type DemoShopOrder } from '../../lib/demo-shop-orders';
import { setDemoOutlet } from '../../state/demo-outlet';
import { NEW_ORDERS_KEY } from './useNewOnlineOrders';
import { useDemoShopOrderSync } from './useDemoShopOrderSync';

const order = (): DemoShopOrder => ({
  code: 'DEMO-1', statusToken: 't', idempotencyKey: 'k', slug: 'toys', createdAt: Date.now(), updatedAt: Date.now(), status: 'new', paymentState: 'awaiting',
  paymentPreference: 'upi', fulfilment: 'pickup', customerName: 'A', customerPhone: '9', customerEmail: null, address: null, items: [],
  subtotalMinor: 0, deliveryFeeMinor: 0, totalMinor: 0, saleOrderId: null, cancelReason: null,
});
const setup = () => {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { spy, wrapper };
};
const keys = (spy: ReturnType<typeof setup>['spy']) => spy.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey[0]);
afterEach(() => { setDemoOutlet(null); localStorage.clear(); });

describe('useDemoShopOrderSync', () => {
  it('refreshes the shop order screens when another tab changes this outlet\'s orders', async () => {
    setDemoOutlet('toys');
    const { spy, wrapper } = setup();
    renderHook(() => useDemoShopOrderSync(), { wrapper });
    await new Promise((r) => setTimeout(r, 20)); // the store loads lazily
    window.dispatchEvent(new StorageEvent('storage', { key: 'shop-demo-orders:v1:toys' }));
    await waitFor(() => expect(keys(spy)).toEqual(expect.arrayContaining(['shop-orders', 'shop-order', NEW_ORDERS_KEY[0]])));
  });
  it('also refreshes for an order saved in this tab, and ignores other outlets\' keys', async () => {
    setDemoOutlet('toys');
    const { spy, wrapper } = setup();
    renderHook(() => useDemoShopOrderSync(), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new StorageEvent('storage', { key: 'shop-demo-orders:v1:grocers' }));
    expect(spy).not.toHaveBeenCalled();
    saveDemoShopOrder(order());
    await waitFor(() => expect(spy).toHaveBeenCalled());
  });
  it('does nothing outside a demo outlet that has a shop', async () => {
    setDemoOutlet('classic');
    const { spy, wrapper } = setup();
    renderHook(() => useDemoShopOrderSync(), { wrapper });
    await new Promise((r) => setTimeout(r, 20));
    window.dispatchEvent(new StorageEvent('storage', { key: 'shop-demo-orders:v1:toys' }));
    expect(spy).not.toHaveBeenCalled();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import type { AdminShopOrder, AdminShopOrderDetail } from './shop-admin-types';

export const order = (over: Partial<AdminShopOrder> = {}): AdminShopOrder => ({
  id: 'o1', code: 'SH-1001', status: 'new', paymentState: 'awaiting', paymentPreference: 'upi', fulfilment: 'delivery',
  customerName: 'Asha Rao', customerPhone: '+91 98765 43210', customerEmail: 'asha@example.com',
  address: { line1: '12 MG Road', city: 'Pune', pincode: '411001' }, currency: 'INR',
  subtotalMinor: 5000, deliveryFeeMinor: 4000, totalMinor: 9000, orderId: null, createdAt: Math.floor(Date.now() / 1000) - 600, updatedAt: Math.floor(Date.now() / 1000) - 300, ...over,
});
export const detail = (over: Partial<AdminShopOrderDetail> = {}): AdminShopOrderDetail => ({
  ...order(), items: [{ id: 'i1', variantId: 'v1', name: 'Blue mug', sku: 'MUG-1', quantity: 2, unitPriceMinor: 2500, lineTotalMinor: 5000 }], ...over,
});

export function Where() { const l = useLocation(); return <output aria-label="location">{l.pathname}</output>; }

/** Renders at `path` inside the providers the shop admin screens use. */
export function renderAt(ui: ReactElement, { path, route = path, qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }) }: { path: string; route?: string; qc?: QueryClient }) {
  return render(
    <QueryClientProvider client={qc}><AnnouncerProvider><ToastProvider>
      <MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>
    </ToastProvider></AnnouncerProvider></QueryClientProvider>,
  );
}
export const sessionValue = (over: Record<string, unknown> = {}) => ({
  mode: 'live', status: 'ready', can: (p: string) => p === 'shop:manage',
  me: { role: 'owner', organization: { currency: 'INR', locale: 'en-IN' }, stores: [{ id: 's1', name: 'Main' }] },
  workspace: { storeId: 's1', registerId: null }, ...over,
});

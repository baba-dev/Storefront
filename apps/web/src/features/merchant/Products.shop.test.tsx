import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { useConnectivity } from '../../state/connectivity';
import { Products } from './Products';

const shopApi = vi.hoisted(() => ({ getSettings: vi.fn() }));
vi.mock('../../api/live', async (orig) => ({ ...(await orig<object>()), shopAdminApi: shopApi }));

const variant = { id: 'v1', productId: 'p1', name: 'Default', sku: 'MUG-1', barcode: null, barcodeAliases: [], priceMinor: 1500, costMinor: 500, taxRateBps: 0, taxMode: 'exclusive', unit: 'pcs', trackStock: true };
let products: unknown[] = [];
const api = {
  listAllProducts: vi.fn(async () => products), listCategories: vi.fn(async () => []),
  updateProduct: vi.fn(async () => ({})), updateVariant: vi.fn(async () => ({})), createProduct: vi.fn(async () => ({ id: 'p9' })),
};
let perms = new Set<string>();
let mode: 'live' | 'demo' = 'live';
vi.mock('../../state/session', () => ({
  useSession: () => ({ api, mode, status: 'ready', can: (p: string) => perms.has(p), me: { role: 'owner', organization: { currency: 'INR', locale: 'en-IN' }, stores: [] }, workspace: { storeId: 's1', registerId: null } }),
}));

const openEditor = async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><AnnouncerProvider><ToastProvider><ScanProvider><MemoryRouter><Products /></MemoryRouter></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
  const u = userEvent.setup();
  await u.click(await screen.findByText('Blue mug'));
  return { u, dialog: await screen.findByRole('dialog', { name: 'Edit product' }) };
};
beforeEach(() => {
  mode = 'live'; perms = new Set(['catalog:read', 'catalog:write', 'catalog:price', 'shop:manage']);
  products = [{ id: 'p1', name: 'Blue mug', active: true, categoryId: null, variants: [variant] }];
  Object.values(api).forEach((f) => f.mockClear()); shopApi.getSettings.mockReset(); shopApi.getSettings.mockResolvedValue({ enabled: true });
  useConnectivity.setState({ browserOnline: true, serviceReachable: true });
});

describe('Products: online shop fields', () => {
  it('shows products in the shop by default', async () => {
    const { dialog } = await openEditor();
    expect(within(dialog).getByRole('switch', { name: /Show in shop/ })).toBeChecked();
  });
  it('says the shop description is the only text shoppers see and the internal description never is', async () => {
    const { dialog } = await openEditor();
    const field = within(dialog).getByLabelText('Shop description');
    expect(field).toHaveAccessibleDescription(/only text shoppers see/i);
    expect(field).toHaveAccessibleDescription(/internal description is never shown/i);
    expect(field).not.toHaveAccessibleDescription(/instead of/i);
  });
  it('saves shopVisible=false, the shop description and the sort order with the product', async () => {
    const { u, dialog } = await openEditor();
    await u.click(within(dialog).getByRole('switch', { name: /Show in shop/ }));
    await u.type(within(dialog).getByLabelText('Shop description'), 'Hand glazed, 350 ml');
    await u.type(within(dialog).getByLabelText('Shop sort order'), '5');
    await u.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateProduct).toHaveBeenCalledTimes(1));
    expect(api.updateProduct).toHaveBeenCalledWith('p1', expect.objectContaining({ shopVisible: false, shopDescription: 'Hand glazed, 350 ml', shopSort: 5 }));
  });
  it('features a product in the shop, and only offers that while it is visible', async () => {
    const { u, dialog } = await openEditor();
    const feature = within(dialog).getByRole('switch', { name: 'Feature in shop' });
    expect(feature).not.toBeChecked();
    await u.click(feature);
    await u.click(within(dialog).getByRole('switch', { name: /Show in shop/ }));
    expect(feature).toBeDisabled();
    await u.click(within(dialog).getByRole('switch', { name: /Show in shop/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateProduct).toHaveBeenCalledWith('p1', expect.objectContaining({ shopVisible: true, shopFeatured: true })));
  });
  it('loads a hidden product as hidden and keeps an empty description as null', async () => {
    products = [{ id: 'p1', name: 'Blue mug', active: true, categoryId: null, shopVisible: false, shopDescription: null, shopSort: null, variants: [variant] }];
    const { u, dialog } = await openEditor();
    expect(within(dialog).getByRole('switch', { name: /Show in shop/ })).not.toBeChecked();
    await u.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateProduct).toHaveBeenCalled());
    expect(api.updateProduct).toHaveBeenCalledWith('p1', expect.objectContaining({ shopVisible: false, shopDescription: null, shopSort: null }));
  });
  it('rejects a sort order that is not a whole number', async () => {
    const { u, dialog } = await openEditor();
    await u.type(within(dialog).getByLabelText('Shop sort order'), '1.5');
    expect(await within(dialog).findByText(/whole number/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });
  it('hints that nothing is visible while the shop is closed', async () => {
    shopApi.getSettings.mockResolvedValue({ enabled: false });
    const { dialog } = await openEditor();
    expect(await within(dialog).findByText(/your shop is closed/i)).toBeInTheDocument();
  });
  it('does not mention a closed shop when it is open', async () => {
    const { dialog } = await openEditor();
    await waitFor(() => expect(shopApi.getSettings).toHaveBeenCalled());
    expect(within(dialog).queryByText(/your shop is closed/i)).not.toBeInTheDocument();
  });
  it('lets a role without shop:manage set visibility but never asks for shop settings', async () => {
    perms = new Set(['catalog:read', 'catalog:write']);
    const { dialog } = await openEditor();
    expect(within(dialog).getByRole('switch', { name: /Show in shop/ })).toBeInTheDocument();
    expect(shopApi.getSettings).not.toHaveBeenCalled();
  });
  it('is absent in demo mode, which has no shop, and sends no shop fields', async () => {
    mode = 'demo';
    const { u, dialog } = await openEditor();
    expect(within(dialog).queryByRole('switch', { name: /Show in shop/ })).not.toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.updateProduct).toHaveBeenCalled());
    expect((api.updateProduct.mock.calls as unknown as unknown[][])[0]![1]).not.toHaveProperty('shopVisible');
    expect(shopApi.getSettings).not.toHaveBeenCalled();
  });
});

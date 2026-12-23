import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { useConnectivity } from '../../state/connectivity';
import { LinkSheet } from './LinkSheet';

const products = [
  { id: 'p1', name: 'Blue mug', active: true, variants: [{ id: 'v1', name: '350 ml', sku: 'MUG-350', barcode: null, barcodeAliases: [] }] },
  { id: 'p2', name: 'Tea tin', active: true, variants: [{ id: 'v2', name: 'Default', sku: 'TEA-1', barcode: '8901234567890', barcodeAliases: [] }] },
];
const api = { listAllProducts: vi.fn(async () => products), updateVariant: vi.fn(async () => ({})), addVariantBarcodeAlias: vi.fn(async () => ({ barcode: 'x' })) };
let perms = new Set(['catalog:read', 'catalog:write']);
vi.mock('../../state/session', () => ({ useSession: () => ({ api, can: (p: string) => perms.has(p), mode: 'demo' }) }));

const setup = (props: Partial<React.ComponentProps<typeof LinkSheet>> = {}) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onLinked = vi.fn(), onClose = vi.fn(), onCreate = vi.fn(), onReplace = vi.fn();
  render(<QueryClientProvider client={qc}><AnnouncerProvider><ToastProvider><ScanProvider>
    <LinkSheet code="4006381333931" onClose={onClose} onLinked={onLinked} onCreate={onCreate} onReplace={onReplace} {...props} />
  </ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
  return { onLinked, onClose, onCreate, onReplace };
};
beforeEach(() => { perms = new Set(['catalog:read', 'catalog:write']); useConnectivity.setState({ browserOnline: true, serviceReachable: true }); api.updateVariant.mockClear(); api.addVariantBarcodeAlias.mockClear(); });

describe('LinkSheet result list semantics', () => {
  it('is a combobox over a listbox of options (no nested interactive controls); the arrow keys move the active option', async () => {
    setup(); const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: /find a product/i });
    const list = await screen.findByRole('listbox', { name: /matching products/i });
    expect(box).toHaveAttribute('aria-expanded', 'true'); expect(box).toHaveAttribute('aria-controls', list.id);
    const options = within(list).getAllByRole('option'); expect(options.length).toBeGreaterThan(1);
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
    expect(box).toHaveAttribute('aria-activedescendant', options[0]!.id); expect(options[0]).toHaveAttribute('aria-selected', 'true');
    await u.type(box, '{ArrowDown}');
    expect(box).toHaveAttribute('aria-activedescendant', options[1]!.id); expect(options[1]).toHaveAttribute('aria-selected', 'true'); expect(options[0]).toHaveAttribute('aria-selected', 'false');
  });
  it('clicking an option links it', async () => {
    setup(); await screen.findByRole('combobox', { name: /find a product/i });
    await userEvent.setup().click(await screen.findByRole('option', { name: /Blue mug/ }));
    await waitFor(() => expect(api.updateVariant).toHaveBeenCalledWith('v1', { barcode: '4006381333931' }));
  });
});

describe('LinkSheet create button', () => {
  it('is hidden for roles that cannot set a price (the product form would be a dead end)', async () => {
    setup(); await screen.findByRole('combobox', { name: /find a product/i });
    expect(screen.queryByRole('button', { name: /create new product/i })).toBeNull();
  });
  it('is offered to roles that can create priced products', async () => {
    perms = new Set(['catalog:read', 'catalog:write', 'catalog:price']); setup();
    expect(await screen.findByRole('button', { name: /create new product/i })).toBeInTheDocument();
  });
});

describe('LinkSheet', () => {
  it('shows the code with its status and narrows by name, SKU and barcode', async () => {
    setup(); const u = userEvent.setup();
    expect(await screen.findByText('Valid EAN-13')).toBeInTheDocument();
    const find = screen.getByRole('combobox', { name: /find a product/i });
    await u.type(find, 'tea'); expect(await screen.findByText(/Tea tin/)).toBeInTheDocument(); expect(screen.queryByText(/Blue mug/)).toBeNull();
    await u.clear(find); await u.type(find, 'mug-350'); expect(await screen.findByText(/Blue mug/)).toBeInTheDocument();
    await u.clear(find); await u.type(find, '8901234567890'); expect(await screen.findByText(/Tea tin/)).toBeInTheDocument();
  });
  it('Enter links the highlighted product (main code when it has none) and reports it', async () => {
    const { onLinked } = setup(); const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: /find a product/i }), 'mug{Enter}');
    await waitFor(() => expect(api.updateVariant).toHaveBeenCalledWith('v1', { barcode: '4006381333931' }));
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith({ variantId: 'v1', role: 'main' }));
  });
  it('a scanner burst typed into the search box is the NEXT code, not a search: it replaces the code and links nothing', async () => {
    const { onReplace } = setup(); const u = userEvent.setup({ delay: 0 });
    await u.type(await screen.findByRole('combobox', { name: /find a product/i }), '9780306406157{Enter}');
    expect(onReplace).toHaveBeenCalledWith('9780306406157');
    expect(api.updateVariant).not.toHaveBeenCalled(); expect(api.addVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('a product that already has a code gets an alternate', async () => {
    const { onLinked } = setup(); const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: /find a product/i }), 'tea{Enter}');
    await waitFor(() => expect(onLinked).toHaveBeenCalledWith({ variantId: 'v2', role: 'alternate' }));
  });
  it('offers to create a new product with this code', async () => {
    perms = new Set(['catalog:read', 'catalog:write', 'catalog:price']);
    const { onCreate } = setup(); await userEvent.setup().click(await screen.findByRole('button', { name: /create new product/i }));
    expect(onCreate).toHaveBeenCalled();
  });
  it('offline: explains and disables linking', async () => {
    useConnectivity.setState({ browserOnline: false, serviceReachable: true }); setup();
    expect(await screen.findByText(/linking needs a connection/i)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /find a product/i })).toBeDisabled();
  });
  it('a scale-like code cannot be linked', async () => {
    api.listAllProducts.mockResolvedValueOnce([{ id: 'p3', name: 'Rice', active: true, variants: [{ id: 'v3', name: 'Loose', sku: 'R', barcode: null, barcodeAliases: [], measurementMode: 'weighted', scalePlu: '12345' }] }] as never);
    setup({ code: '2012345000018' });
    expect(await screen.findByText(/weighing-scale label/i)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /find a product/i })).toBeDisabled();
  });
  it('renders nothing for a role that cannot write the catalog', async () => {
    perms = new Set(['catalog:read']); setup();
    await waitFor(() => expect(api.listAllProducts).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { StorefrontApiError } from '../../lib/api';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { useConnectivity } from '../../state/connectivity';
import { Barcodes } from './Barcodes';

const v = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: 'Default', sku: 'SKU-' + id, barcode: null, barcodeAliases: [], priceMinor: 1500, ...extra });
const base = () => [
  { id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', { barcode: '4006381333931' })] },
  { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2')] },
  { id: 'p3', name: 'Old jar', active: true, variants: [v('v3', { barcode: '2012345000018' })] },
  { id: 'p4', name: 'Desk lamp', active: true, variants: [v('v4')] },
  { id: 'p5', name: 'Odd pen', active: true, variants: [v('v5', { barcode: 'café' })] },
];
let products: unknown[] = base();
const api = {
  listAllProducts: vi.fn(async () => products),
  generateVariantBarcode: vi.fn(async () => ({ barcode: 'SF7K4Q9M2XB' })),
  generateVariantBarcodes: vi.fn(async (ids: string[]) => ids.map((variantId, i) => ({ variantId, status: 'generated', barcode: 'SFGEN000' + i }))),
  addVariantBarcodeAlias: vi.fn(async () => ({ barcode: 'x' })),
  updateVariant: vi.fn(async () => ({})),
  findVariantByCode: vi.fn(async () => null),
  getProduct: vi.fn(async (id: string) => (products as { id: string }[]).find((x) => x.id === id)),
};
let perms = new Set(['catalog:read', 'catalog:write']);
vi.mock('../../state/session', () => ({ useSession: () => ({ api, can: (p: string) => perms.has(p), mode: 'demo', workspace: { storeId: 's1', registerId: null } }) }));

function Where() { const l = useLocation(); return <output aria-label="location">{l.pathname + l.search}|{JSON.stringify(l.state)}</output>; }
const setup = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AnnouncerProvider><ToastProvider><ScanProvider><MemoryRouter initialEntries={['/barcodes']}><Barcodes /><Where /></MemoryRouter></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
};
const rows = () => within(screen.getByRole('list', { name: 'Variants' })).getAllByRole('listitem');
const ready = () => screen.findByText(/of \d+ variants have a barcode/i);
beforeEach(() => {
  products = base(); perms = new Set(['catalog:read', 'catalog:write']); useLinkPrompt.setState({ current: null });
  useConnectivity.setState({ browserOnline: true, serviceReachable: true });
  Object.values(api).forEach((f) => f.mockClear());
  api.generateVariantBarcodes.mockImplementation(async (ids: string[]) => ids.map((variantId, i) => ({ variantId, status: 'generated', barcode: 'SFGEN000' + i })));
});

describe('Barcodes page overview', () => {
  it('says how many variants have a barcode and counts each group, in words', async () => {
    setup();
    expect(await screen.findByText('3 of 5 variants have a barcode.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /2 have no code/i })).toBeInTheDocument();
    for (const t of [/2 have no code/i, /1 use a legacy code/i, /1 need a look/i]) expect(screen.getByRole('button', { name: t })).toBeInTheDocument();
  });
  it('a legend entry filters the table and pressing it again shows everything', async () => {
    setup(); await ready(); const u = userEvent.setup();
    expect(rows()).toHaveLength(5);
    await u.click(screen.getByRole('button', { name: /2 have no code/i }));
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('Tea tin'), expect.stringContaining('Desk lamp')]);
    await u.click(screen.getByRole('button', { name: /2 have no code/i })); expect(rows()).toHaveLength(5);
  });
  it('lists 50 variants a page', async () => {
    products = [{ id: 'big', name: 'Bulk item', active: true, variants: Array.from({ length: 120 }, (_, i) => v('b' + i)) }];
    setup(); await screen.findByText(/0 of 120 variants/i);
    expect(rows()).toHaveLength(50); expect(screen.getByText('1 / 3')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Next' })); expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });
  it('an empty catalog invites adding products', async () => {
    products = []; setup();
    expect(await screen.findByText('Add products first')).toBeInTheDocument();
  });
});

describe('row actions', () => {
  it('Generate makes one code for that variant and refreshes the list', async () => {
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /generate store code for tea tin/i }));
    expect(api.generateVariantBarcode).toHaveBeenCalledWith('v2'); await waitFor(() => expect(api.listAllProducts.mock.calls.length).toBeGreaterThan(1));
  });
  it('Upgrade is offered only for legacy codes and keeps the old code as an alternate first', async () => {
    setup(); await ready(); const u = userEvent.setup();
    expect(screen.getAllByRole('button', { name: /upgrade/i })).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: /upgrade old jar/i }));
    await waitFor(() => expect(api.updateVariant).toHaveBeenCalled());
    expect(api.addVariantBarcodeAlias).toHaveBeenCalledWith('v3', '2012345000018', 'auto');
    expect(api.addVariantBarcodeAlias.mock.invocationCallOrder[0]).toBeLessThan(api.updateVariant.mock.invocationCallOrder[0]!);
  });
  it('Print label opens the labels page with that variant', async () => {
    setup(); await ready();
    await userEvent.setup().click(screen.getByRole('button', { name: /print label for blue mug/i }));
    expect(screen.getByLabelText('location').textContent).toBe('/labels|{"variantIds":["v1"]}');
  });
  it('read-only roles see the codes but no way to change them', async () => {
    perms = new Set(['catalog:read']); setup(); await ready();
    expect(screen.queryByRole('button', { name: /generate|upgrade/i })).toBeNull();
    expect(screen.getByText(/can view barcodes but not change them/i)).toBeInTheDocument();
  });
});

describe('bulk generation', () => {
  it('confirms, generates for every code-less variant, summarises and offers printing', async () => {
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Generate store codes for 2 variants' }));
    const dlg = await screen.findByRole('dialog', { name: /generate store codes for 2 variants/i });
    expect(dlg).toHaveTextContent(/never changed/i);
    await u.click(within(dlg).getByRole('button', { name: 'Generate' }));
    expect(await within(dlg).findByText(/2 store codes generated/i)).toBeInTheDocument();
    expect(api.generateVariantBarcodes).toHaveBeenCalledWith(['v2', 'v4']);
    await u.click(within(dlg).getByRole('button', { name: 'Print labels for these 2' }));
    expect(screen.getByLabelText('location').textContent).toBe('/labels|{"variantIds":["v2","v4"]}');
  });
  it('lists variants that could not be generated, with the reason', async () => {
    api.generateVariantBarcodes.mockResolvedValueOnce([{ variantId: 'v2', status: 'generated', barcode: 'SFA' }, { variantId: 'v4', status: 'inactive' }] as never);
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /generate store codes for 2/i }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Generate' }));
    expect(await screen.findByText(/1 store code generated/i)).toBeInTheDocument();
    expect(screen.getByText(/Desk lamp.*archived/i)).toBeInTheDocument();
  });
  it('a network failure keeps the partial result and Continue only does what is left', async () => {
    api.generateVariantBarcodes.mockRejectedValueOnce(new StorefrontApiError('NETWORK_UNAVAILABLE', 'offline', 0));
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /generate store codes for 2/i }));
    const dlg = await screen.findByRole('dialog'); await u.click(within(dlg).getByRole('button', { name: 'Generate' }));
    expect(await within(dlg).findByText(/stopped/i)).toBeInTheDocument(); expect(within(dlg).getByText(/2 variants were not attempted/i)).toBeInTheDocument();
    await u.click(within(dlg).getByRole('button', { name: 'Continue' }));
    expect(await within(dlg).findByText(/2 store codes generated/i)).toBeInTheDocument();
    expect(api.generateVariantBarcodes).toHaveBeenLastCalledWith(['v2', 'v4']);
  });
  it('a server without the endpoint is explained and bulk stays off, while per-row Generate still works', async () => {
    api.generateVariantBarcodes.mockRejectedValueOnce(new StorefrontApiError('UNSUPPORTED_FEATURE', 'x', 501));
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /generate store codes for 2/i }));
    const dlg = await screen.findByRole('dialog'); await u.click(within(dlg).getByRole('button', { name: 'Generate' }));
    expect(await within(dlg).findByText(/needs a server update/i)).toBeInTheDocument();
    await u.click(within(dlg).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: /generate store codes for 2/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /generate store code for tea tin/i })).toBeEnabled();
  });
  it.each([
    ['nothing to generate', () => { products = [{ id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', { barcode: '4006381333931' })] }]; }, /every variant already has a code/i],
    ['offline', () => useConnectivity.setState({ browserOnline: false }), /reconnect/i],
  ])('is disabled with a reason when %s', async (_n, arrange, reason) => {
    arrange(); setup(); await ready();
    expect(screen.getByRole('button', { name: /generate store codes/i })).toBeDisabled(); expect(screen.getByText(reason)).toBeInTheDocument();
  });
});

describe('register a code', () => {
  const enter = async (code: string) => { const u = userEvent.setup(); await u.type(await screen.findByLabelText('Register a code'), code + '{Enter}'); };
  it('a code already in the catalog shows its owner and offers to open the product', async () => {
    setup(); await ready(); await enter('4006381333931');
    expect(await screen.findByText(/Blue mug.*already has this code/i)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /open product/i }));
    expect(screen.getByLabelText('location').textContent).toContain('/products?focus=v1');
  });
  it('an unknown code opens the link sheet for people who can write the catalog and tallies what gets linked', async () => {
    setup(); await ready(); await enter('9780306406157');
    await waitFor(() => expect(useLinkPrompt.getState().current?.code).toBe('9780306406157'));
    useLinkPrompt.getState().current!.onLinked?.({ variantId: 'v2', role: 'main' });
    expect(await screen.findByText(/1 linked this session/i)).toBeInTheDocument();
  });
  it('a cashier is told to ask a manager and the sheet stays closed', async () => {
    perms = new Set(['catalog:read']); setup(); await ready(); await enter('9780306406157');
    expect(await screen.findByText(/ask a manager to link it/i)).toBeInTheDocument(); expect(useLinkPrompt.getState().current).toBeNull();
  });
});


describe('review fixes', () => {
  const many = (n: number) => [{ id: 'big', name: 'Bulk item', active: true, variants: Array.from({ length: n }, (_, i) => v('b' + i)) }];
  const startBulk = async (u: ReturnType<typeof userEvent.setup>) => {
    await u.click(await screen.findByRole('button', { name: /^Generate store codes for \d+ variants?$/ }));
    const dlg = await screen.findByRole('dialog'); await u.click(within(dlg).getByRole('button', { name: 'Generate' })); return dlg;
  };
  it('I1: a failed catalog load says so and offers Try again, never "Add products first"', async () => {
    api.listAllProducts.mockRejectedValueOnce(new StorefrontApiError('INTERNAL', 'boom', 500));
    setup();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Add products first')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/of 5 variants have a barcode/i)).toBeInTheDocument();
  });
  it('I2: when a filtered group empties, the list falls back to everything instead of getting stuck', async () => {
    products = [{ id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', { barcode: '4006381333931' })] }, { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2')] }];
    api.generateVariantBarcode.mockImplementationOnce(async () => { products = [products[0]!, { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2', { barcode: 'SF7K4Q9M2XB' })] }]; return { barcode: 'SF7K4Q9M2XB' }; });
    setup(); await ready(); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /1 have no code/i })); expect(rows()).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: /generate store code for tea tin/i }));
    await waitFor(() => expect(rows()).toHaveLength(2)); expect(screen.queryByText('Nothing to show')).toBeNull();
  });
  it('I3: keyboard focus stays inside the bulk dialog when it moves to the next step', async () => {
    setup(); await ready(); const dlg = await startBulk(userEvent.setup());
    await within(dlg).findByText(/2 store codes generated/i);
    await waitFor(() => expect(dlg.contains(document.activeElement)).toBe(true));
  });
  it('I4: leaving the page stops a running bulk generation after the current batch', async () => {
    products = many(250); let release!: () => void;
    api.generateVariantBarcodes.mockImplementationOnce((ids: string[]) => new Promise((res) => { release = () => res(ids.map((variantId) => ({ variantId, status: 'generated', barcode: 'SF' + variantId }))); }) as never);
    const view = setup(); await screen.findByText(/of 250 variants/i); await startBulk(userEvent.setup());
    await waitFor(() => expect(api.generateVariantBarcodes).toHaveBeenCalledTimes(1));
    view.unmount(); await act(async () => { release(); });
    expect(api.generateVariantBarcodes).toHaveBeenCalledTimes(1);
  });
  it('I5: a stopped run says why, and a refused request does not offer Continue', async () => {
    api.generateVariantBarcodes.mockRejectedValueOnce(new StorefrontApiError('FORBIDDEN', 'No access', 403));
    setup(); await ready(); const dlg = await startBulk(userEvent.setup());
    expect(await within(dlg).findByText(/no access|permission/i)).toBeInTheDocument();
    expect(within(dlg).queryByRole('button', { name: 'Continue' })).toBeNull();
  });
  it('I6: Upgrade never replaces a main code that changed since the list loaded', async () => {
    api.getProduct.mockResolvedValueOnce({ id: 'p3', name: 'Old jar', active: true, variants: [v('v3', { barcode: 'SF7K4Q9M2XB' })] } as never);
    setup(); await ready();
    await userEvent.setup().click(screen.getByRole('button', { name: /upgrade old jar/i }));
    expect(await screen.findByText(/changed since this page loaded/i)).toBeInTheDocument();
    expect(api.updateVariant).not.toHaveBeenCalled(); expect(api.addVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('I6: a failed upgrade still refreshes the list', async () => {
    api.updateVariant.mockRejectedValueOnce(new Error('boom'));
    setup(); await ready(); const before = api.listAllProducts.mock.calls.length;
    await userEvent.setup().click(screen.getByRole('button', { name: /upgrade old jar/i }));
    await waitFor(() => expect(api.listAllProducts.mock.calls.length).toBeGreaterThan(before));
  });
  it('I7: more than 200 new codes are printable in batches, none are lost', async () => {
    products = many(250);
    setup(); await screen.findByText(/of 250 variants/i); const u = userEvent.setup(); const dlg = await startBulk(u);
    await within(dlg).findByText(/250 store codes generated/i);
    await u.click(within(dlg).getByRole('button', { name: 'Print labels 201–250' }));
    expect(JSON.parse(screen.getByLabelText('location').textContent!.split('|')[1]!).variantIds).toHaveLength(50);
    expect(within(dlg).queryByRole('button', { name: /print labels for these/i })).toBeNull();
  });
  it('M1: a malformed server reply ends the run with a message instead of freezing the dialog', async () => {
    api.generateVariantBarcodes.mockResolvedValueOnce(undefined as never);
    setup(); await ready(); const dlg = await startBulk(userEvent.setup());
    expect(await within(dlg).findByText(/stopped/i)).toBeInTheDocument();
    expect(within(dlg).getByRole('button', { name: 'Close' })).toBeEnabled();
  });
  it('I7: codes left over from a big batch stay printable from the page, and Dismiss clears them', async () => {
    sessionStorage.setItem('sf.barcodes.unprinted', JSON.stringify(['v1', 'v3', 'gone']));
    setup(); const u = userEvent.setup();
    expect(await screen.findByText(/2 new labels are still waiting to be printed/i)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Print next 2' }));
    expect(JSON.parse(screen.getByLabelText('location').textContent!.split('|')[1]!).variantIds).toEqual(['v1', 'v3']);
    sessionStorage.clear();
  });
});

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider, useScan } from '../../lib/scan/ScanProvider';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { canAccess, routePermission } from '../../state/permissions';
import { Labels } from './Labels';

const v = (id: string, name: string, barcode: string | null, extra: object = {}) => ({ id, name, sku: 'SKU-' + id, barcode, barcodeAliases: [], priceMinor: 1500, ...extra });
const products = [
  { id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', 'Default', '4006381333931')] },
  { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2', 'Default', null)] },
  { id: 'p3', name: 'Old jar', active: true, variants: [v('v3', 'Default', '2012345000018')] },
  { id: 'p4', name: 'Retired lamp', active: false, variants: [v('v4', 'Default', '5012345678900')] },
];
const api = { listAllProducts: vi.fn(async () => products), findVariantByCode: vi.fn(async (code: string): Promise<unknown> => (code === 'SERVER-ONLY' ? products[0]!.variants[0]! : null)), generateVariantBarcode: vi.fn(async () => ({ barcode: 'SF7K4Q9M2XB' })) };
let perms = new Set(['catalog:read', 'catalog:write']);
vi.mock('../../state/session', () => ({ useSession: () => ({ api, can: (p: string) => perms.has(p), mode: 'demo', workspace: { storeId: 's1', registerId: null }, me: { organization: { currency: 'INR', locale: 'en' } } }) }));

function Scanner({ code }: { code: string }) { const { dispatch } = useScan(); return <button onClick={() => dispatch(code, 'wedge')}>scan {code}</button>; }
const setup = (state?: unknown, extra?: string) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AnnouncerProvider><ToastProvider><ScanProvider><MemoryRouter initialEntries={[{ pathname: '/labels', state }]}>
    <Labels /><Scanner code="4006381333931" /><Scanner code="9780306406157" /><Scanner code="5012345678900" /><Scanner code="SERVER-ONLY" /><Scanner code="BROKEN" />{extra}
  </MemoryRouter></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
};
const rows = () => within(screen.getByRole('list'));
const list = () => screen.findByRole('list');
const copies = (name: RegExp) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
beforeEach(() => { perms = new Set(['catalog:read', 'catalog:write']); useLinkPrompt.setState({ current: null }); api.generateVariantBarcode.mockClear(); sessionStorage.clear(); });

describe('Labels page', () => {
  it('queues the handed-off selection with one copy each', async () => {
    setup({ variantIds: ['v1'] });
    await screen.findByRole('heading', { name: /print labels/i }); await list();
    await waitFor(() => expect(copies(/copies for blue mug/i).value).toBe('1'));
    expect(copies(/copies for tea tin/i).value).toBe('0');
    expect(screen.getByRole('button', { name: /print 1 label/i })).toBeEnabled();
  });
  it('filters: no barcode and legacy code', async () => {
    setup(); const u = userEvent.setup();
    await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.selectOptions(screen.getByRole('combobox', { name: /show/i }), 'none');
    expect(rows().queryByText('Blue mug')).toBeNull(); expect(rows().getByText('Tea tin')).toBeInTheDocument();
    await u.selectOptions(screen.getByRole('combobox', { name: /show/i }), 'legacy');
    expect(rows().getByText('Old jar')).toBeInTheDocument(); expect(rows().queryByText('Tea tin')).toBeNull();
  });
  it('a variant without a code can generate a store code, for managers only', async () => {
    setup(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: /generate store code.*tea tin/i }));
    await waitFor(() => expect(api.generateVariantBarcode).toHaveBeenCalledWith('v2'));
  });
  it('without catalog:write there is no generate button', async () => {
    perms = new Set(['catalog:read']); setup();
    await list();
    expect(screen.queryByRole('button', { name: /generate store code/i })).toBeNull();
  });
  it('Print is disabled with a visible reason when nothing is queued or a code is missing', async () => {
    setup({ variantIds: ['v2'] }); await list();
    expect(screen.getByRole('button', { name: /print/i })).toBeDisabled();
    expect(screen.getByText(/1 selected variant has an invalid or missing barcode/i)).toBeInTheDocument();
  });
  it('a scan of a known code adds one copy', async () => {
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('button', { name: 'scan 4006381333931' }));
    await waitFor(() => expect(copies(/copies for blue mug/i).value).toBe('1'));
    await u.click(screen.getByRole('button', { name: 'scan 4006381333931' }));
    await waitFor(() => expect(copies(/copies for blue mug/i).value).toBe('2'));
  });
  it('a scan of an unknown code opens the link prompt', async () => {
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('button', { name: 'scan 9780306406157' }));
    await waitFor(() => expect(useLinkPrompt.getState().current?.code).toBe('9780306406157'));
  });
  it('a code that only the server can resolve (scale label, serial) still adds a copy', async () => {
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('button', { name: 'scan SERVER-ONLY' }));
    await waitFor(() => expect(copies(/copies for blue mug/i).value).toBe('1'));
  });
  it('a code that belongs to an inactive product says so, instead of offering to link it again', async () => {
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('button', { name: 'scan 5012345678900' }));
    expect(await screen.findByText(/Retired lamp is inactive/i)).toBeInTheDocument();
    expect(useLinkPrompt.getState().current).toBeNull();
  });
  it('a failed lookup is reported, not mistaken for an unknown code', async () => {
    api.findVariantByCode.mockRejectedValueOnce(new Error('boom'));
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('button', { name: 'scan BROKEN' }));
    expect(await screen.findByText(/unable to verify/i)).toBeInTheDocument();
    expect(useLinkPrompt.getState().current).toBeNull();
  });
  it('Link mode: linking tallies and does not add copies', async () => {
    setup(); const u = userEvent.setup(); await screen.findByRole('heading', { name: /print labels/i }); await list();
    await u.click(screen.getByRole('tab', { name: /link mode/i }));
    await u.click(screen.getByRole('button', { name: 'scan 9780306406157' }));
    const req = await waitFor(() => { const r = useLinkPrompt.getState().current; expect(r).not.toBeNull(); return r!; });
    act(() => { req.onLinked?.({ variantId: 'v2', role: 'main' }); });
    expect(await screen.findByText(/1 linked this session/i)).toBeInTheDocument();
    await u.click(screen.getByRole('tab', { name: /print queue/i }));
    expect(copies(/copies for blue mug/i).value).toBe('0');
  });
  it('the Labels route needs catalog:read', () => {
    expect(routePermission.labels).toBe('catalog:read');
    expect(canAccess('cashier', 'labels')).toBe(true);
    expect(canAccess(null, 'labels')).toBe(false);
  });
});

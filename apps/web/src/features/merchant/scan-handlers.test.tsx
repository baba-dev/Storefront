import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { ScanDefaults } from '../barcodes/ScanDefaults';
import { useScan } from '../../lib/scan/ScanProvider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';
import { useConnectivity } from '../../state/connectivity';
import { canScanReceive, countScan, receiveScan, undoCountScan } from './scan-actions';

const v = (id: string, barcode: string | null, extra: object = {}) => ({ id, productId: 'p' + id, name: 'Default', sku: 'SKU-' + id, barcode, barcodeAliases: [], priceMinor: 100, ...extra });
const products = [
  { id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', '4006381333931', { productId: 'p1' })] },
  { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2', '5012345678900', { productId: 'p2', barcodeAliases: ['TEA-ALT'] })] },
];
const api = { listAllProducts: vi.fn(async () => products), findVariantByCode: vi.fn(async (code: string) => (code === 'SERVER-ONLY' ? products[0]!.variants[0]! : null)) };
let perms = new Set(['catalog:read', 'catalog:write']);
vi.mock('../../state/session', () => ({ useSession: () => ({ api, can: (p: string) => perms.has(p), workspace: { storeId: 's1', registerId: null }, mode: 'demo' }) }));

describe('receiveScan', () => {
  const items = [{ id: 'l1', variantId: 'v1', quantity: 5, receivedQuantity: 3 }, { id: 'l2', variantId: 'v2', quantity: 2, receivedQuantity: 0 }];
  it('adds one, capped at what is still outstanding', () => {
    expect(receiveScan(items, {}, 'v1')).toEqual({ kind: 'added', itemId: 'l1', recv: { l1: '1' } });
    expect(receiveScan(items, { l1: '1' }, 'v1')).toEqual({ kind: 'added', itemId: 'l1', recv: { l1: '2' } });
  });
  it('reports a line that is already complete and changes nothing', () => {
    expect(receiveScan(items, { l1: '2' }, 'v1')).toEqual({ kind: 'full', itemId: 'l1', recv: { l1: '2' } });
  });
  it('warns for an item that is not on the order and changes nothing', () => {
    const r = receiveScan(items, { l1: '1' }, 'v-other');
    expect(r).toEqual({ kind: 'not-on-order', recv: { l1: '1' } });
  });
  it('does not guess a quantity for a weighed item: the person types the received weight', () => {
    expect(receiveScan(items, { l1: '1' }, 'v1', true)).toEqual({ kind: 'weighed', itemId: 'l1', recv: { l1: '1' } });
    expect(receiveScan(items, {}, 'v-other', true).kind).toBe('not-on-order');
  });
  it('treats a line that was fully received earlier as complete', () => {
    expect(receiveScan([{ id: 'l9', variantId: 'v9', quantity: 2, receivedQuantity: 2 }], {}, 'v9').kind).toBe('full');
  });
});

describe('canScanReceive', () => {
  it('only while the order is open for receiving and no receive is in flight or unconfirmed', () => {
    const ok = { status: 'ordered' as const, writable: true, unknown: false, busy: false };
    expect(canScanReceive(ok)).toBe(true);
    expect(canScanReceive({ ...ok, status: 'received' })).toBe(false);
    expect(canScanReceive({ ...ok, writable: false })).toBe(false);
    expect(canScanReceive({ ...ok, unknown: true })).toBe(false); // retry must resend the exact same quantities
    expect(canScanReceive({ ...ok, busy: true })).toBe(false);
  });
});

describe('undoCountScan', () => {
  it('removes one unit, not the whole history', () => {
    expect(undoCountScan({ v1: '5' }, 'v1', undefined)).toEqual({ v1: '4' });
    expect(undoCountScan({ v1: '1' }, 'v1', undefined)).toEqual({});
    expect(undoCountScan({ v1: '1' }, 'v1', '0')).toEqual({ v1: '0' });
    expect(undoCountScan({}, 'v1', undefined)).toEqual({});
  });
});

describe('countScan', () => {
  const lines = [{ variantId: 'v1', quantityScale: 1 }, { variantId: 'v2', quantityScale: 1000 }] as never[];
  it('adds one to the counted value, starting from zero', () => {
    expect(countScan(lines, {}, 'v1')).toEqual({ kind: 'added', variantId: 'v1', previous: undefined, values: { v1: '1' } });
    expect(countScan(lines, { v1: '4' }, 'v1')).toEqual({ kind: 'added', variantId: 'v1', previous: '4', values: { v1: '5' } });
  });
  it('does not guess a quantity for a weighed line', () => {
    expect(countScan(lines, {}, 'v2').kind).toBe('weighed');
  });
  it('reports a variant that is not in this count', () => {
    expect(countScan(lines, { v1: '2' }, 'zzz')).toEqual({ kind: 'not-in-count', values: { v1: '2' } });
  });
});

const hit = vi.fn();
function Probe({ code }: { code: string }) { const scan = useResolveScan({ onHit: hit }); return <button onClick={() => void scan(code)}>go {code}</button>; }
const toasts = () => within(document.querySelector('.sf-toasts') as HTMLElement);
const setup = (code: string) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AnnouncerProvider><ToastProvider><ScanProvider><Probe code={code} /></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
beforeEach(() => { perms = new Set(['catalog:read', 'catalog:write']); hit.mockReset(); api.listAllProducts.mockReset().mockResolvedValue(products as never); api.findVariantByCode.mockReset().mockImplementation((async (code: string) => (code === 'SERVER-ONLY' ? products[0]!.variants[0]! : null)) as never); useLinkPrompt.setState({ current: null }); useConnectivity.setState({ browserOnline: true, serviceReachable: true }); });

describe('useResolveScan with a stale catalog', () => {
  it('refetches the catalog so the real product opens, never a made-up one', async () => {
    const fresh = [...products, { id: 'p9', name: 'Brand new mug', active: true, variants: [v('v9', 'SERVER-ONLY', { productId: 'p9' })] }];
    api.listAllProducts.mockResolvedValueOnce(products as never).mockResolvedValue(fresh as never);
    api.findVariantByCode.mockResolvedValueOnce(fresh[2]!.variants[0] as never);
    setup('SERVER-ONLY'); await userEvent.setup().click(screen.getByRole('button', { name: /go server-only/i }));
    await waitFor(() => expect(hit).toHaveBeenCalledWith(expect.objectContaining({ product: expect.objectContaining({ name: 'Brand new mug' }) })));
  });
  it('if the product still cannot be found it says so instead of inventing one', async () => {
    api.findVariantByCode.mockResolvedValueOnce({ ...v('vX', 'SERVER-ONLY', { productId: 'pX' }) } as never);
    setup('SERVER-ONLY'); await userEvent.setup().click(screen.getByRole('button', { name: /go server-only/i }));
    expect(await toasts().findByRole('alert')).toHaveTextContent(/unable to verify/i);
    expect(hit).not.toHaveBeenCalled();
  });
});

describe('useResolveScan', () => {
  it('a main or alternate code resolves from the loaded catalog without asking the server', async () => {
    setup('tea-alt'); const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: /go tea-alt/i }));
    await waitFor(() => expect(hit).toHaveBeenCalledWith(expect.objectContaining({ variant: expect.objectContaining({ id: 'v2' }), product: expect.objectContaining({ name: 'Tea tin' }) })));
    expect(api.findVariantByCode).not.toHaveBeenCalled();
  });
  it('falls back to the server (serial or scale codes) and still finds the product', async () => {
    setup('SERVER-ONLY'); await userEvent.setup().click(screen.getByRole('button', { name: /go server-only/i }));
    await waitFor(() => expect(hit).toHaveBeenCalledWith(expect.objectContaining({ variant: expect.objectContaining({ id: 'v1' }) })));
  });
  it('an unknown code opens the link prompt for a manager', async () => {
    setup('9780306406157'); await userEvent.setup().click(screen.getByRole('button', { name: /go 9780306406157/i }));
    expect(await toasts().findByRole('alert')).toHaveTextContent(/no product found/i);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Link…' }));
    expect(useLinkPrompt.getState().current?.code).toBe('9780306406157'); expect(hit).not.toHaveBeenCalled();
  });
  it('a cashier is told to ask a manager', async () => {
    perms = new Set(['catalog:read']); setup('9780306406157'); await userEvent.setup().click(screen.getByRole('button', { name: /go 9780306406157/i }));
    expect(await toasts().findByRole('alert')).toHaveTextContent(/ask a manager to link it/i);
  });
  it('offline, an unsaved code says so instead of claiming it does not exist', async () => {
    useConnectivity.setState({ browserOnline: false, serviceReachable: true });
    setup('9780306406157'); await userEvent.setup().click(screen.getByRole('button', { name: /go 9780306406157/i }));
    expect(await toasts().findByRole('alert')).toHaveTextContent(/offline/i);
    expect(api.findVariantByCode).not.toHaveBeenCalled();
  });
});

function Where() { const l = useLocation(); return <output aria-label="where">{l.pathname + l.search}</output>; }
function Fire({ code }: { code: string }) { const { dispatch } = useScan(); return <button onClick={() => dispatch(code, 'wedge')}>fire {code}</button>; }
const setupDefault = (code: string, path: string) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AnnouncerProvider><ToastProvider><ScanProvider><MemoryRouter initialEntries={[path]}><ScanDefaults /><Where /><Fire code={code} /></MemoryRouter></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);

describe('ScanDefaults', () => {
  it('a known code on any page opens that product', async () => {
    setupDefault('4006381333931', '/orders'); await userEvent.setup().click(screen.getByRole('button', { name: /fire/i }));
    await waitFor(() => expect(screen.getByLabelText('where')).toHaveTextContent('/products?focus=v1'));
  });
  it('an unknown code offers linking and does not navigate', async () => {
    setupDefault('9780306406157', '/orders'); await userEvent.setup().click(screen.getByRole('button', { name: /fire/i }));
    expect(await toasts().findByRole('alert')).toHaveTextContent(/no product found/i);
    expect(screen.getByLabelText('where')).toHaveTextContent('/orders');
  });
  it('never acts on the register, where a sale is in progress', async () => {
    setupDefault('4006381333931', '/pos'); await userEvent.setup().click(screen.getByRole('button', { name: /fire/i }));
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.getByLabelText('where')).toHaveTextContent('/pos'); expect(api.findVariantByCode).not.toHaveBeenCalled();
  });
});

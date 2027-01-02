import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../lib/api';
import { OnlineOrders } from './OnlineOrders';
import { order, renderAt, sessionValue } from './test-support';

const api = vi.hoisted(() => ({ listOrders: vi.fn() }));
let session: Record<string, unknown> = {};
vi.mock('../../api/live', () => ({ shopAdminApi: api }));
vi.mock('../../state/session', () => ({ useSession: () => session }));

const show = () => renderAt(<OnlineOrders />, { path: '/online-orders' });
beforeEach(() => { session = sessionValue(); api.listOrders.mockReset(); });

describe('Online orders list', () => {
  it('renders every status the server knows with its own label', async () => {
    const statuses = ['new', 'confirmed', 'packed', 'shipped', 'ready', 'completed', 'cancelled'] as const;
    api.listOrders.mockResolvedValue({ data: statuses.map((s, i) => order({ id: 'o' + i, code: 'SH-' + i, status: s })), page: { cursor: null } });
    show();
    const table = await screen.findByRole('table', { name: 'Online orders' });
    const body = within(table).getAllByRole('row').slice(1);
    expect(body).toHaveLength(7);
    for (const label of ['New', 'Confirmed', 'Packed', 'Shipped', 'Ready for pickup', 'Completed', 'Cancelled']) {
      expect(within(table).getAllByText(label, { selector: '.sf-badge' }).length).toBeGreaterThan(0);
    }
  });
  it('shows code, customer, fulfilment, payment preference and state, total and age', async () => {
    api.listOrders.mockResolvedValue({ data: [order({ paymentPreference: 'cod' })], page: { cursor: null } });
    show();
    const row = (await screen.findByRole('link', { name: /Order SH-1001/ })).closest('tr')!;
    expect(row).toHaveTextContent('Asha Rao');
    expect(row).toHaveTextContent('+91 98765 43210');
    expect(row).toHaveTextContent('Delivery');
    expect(row).toHaveTextContent('Cash on delivery');
    expect(row).toHaveTextContent('₹90.00');
    expect(row).toHaveTextContent('10 min ago');
  });
  it('never says payment is confirmed for an order that is still awaiting', async () => {
    api.listOrders.mockResolvedValue({ data: [order(), order({ id: 'o2', code: 'SH-1002', paymentState: 'confirmed', orderId: 'sale1' })], page: { cursor: null } });
    show();
    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(rows[0]).toHaveTextContent('Awaiting payment confirmation');
    expect(rows[0]).not.toHaveTextContent(/paid|Payment confirmed/i);
    expect(rows[1]).toHaveTextContent('Payment confirmed');
  });
  it('warns that reserved items are already out of the stock count while orders are open', async () => {
    api.listOrders.mockResolvedValue({ data: [order(), order({ id: 'o2', code: 'SH-1002', status: 'completed' })], page: { cursor: null } });
    show();
    const note = await screen.findByText(/Reserved items are already taken out of your stock count/);
    expect(note).toHaveTextContent(/add back the items from open online orders, or set them aside first/);
    expect(note.closest('[role="note"], [role="status"], [role="region"], .sf-banner')).not.toBeNull();
  });
  it('does not warn when every order is finished or cancelled, or there are none', async () => {
    api.listOrders.mockResolvedValue({ data: [order({ status: 'completed' }), order({ id: 'o2', code: 'SH-1002', status: 'cancelled' })], page: { cursor: null } });
    const first = show();
    await screen.findByRole('table', { name: 'Online orders' });
    expect(screen.queryByText(/Reserved items are already taken out/)).toBeNull();
    first.unmount();
    api.listOrders.mockResolvedValue({ data: [], page: { cursor: null } });
    show();
    await screen.findByText('No online orders yet');
    expect(screen.queryByText(/Reserved items are already taken out/)).toBeNull();
  });
  it('asks the server for one status when a filter is chosen', async () => {
    api.listOrders.mockResolvedValue({ data: [], page: { cursor: null } });
    show(); const u = userEvent.setup();
    await screen.findByText('No online orders yet');
    expect(api.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ status: null }));
    await u.click(screen.getByRole('button', { name: 'Packed' }));
    await screen.findByText('No packed orders');
    expect(api.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'packed' }));
    expect(screen.getByRole('button', { name: 'Packed' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('narrows the loaded orders by search text', async () => {
    api.listOrders.mockResolvedValue({ data: [order(), order({ id: 'o2', code: 'SH-2000', customerName: 'Ravi Kumar' })], page: { cursor: null } });
    show(); const u = userEvent.setup();
    await screen.findByText('SH-2000');
    await u.type(screen.getByRole('searchbox', { name: /Search loaded orders/ }), 'ravi');
    expect(screen.queryByText('SH-1001')).not.toBeInTheDocument();
    expect(screen.getByText('SH-2000')).toBeInTheDocument();
  });
  it('loads the next page with the server cursor', async () => {
    api.listOrders.mockResolvedValueOnce({ data: [order()], page: { cursor: '1:o1' } }).mockResolvedValueOnce({ data: [order({ id: 'o2', code: 'SH-0999' })], page: { cursor: null } });
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByText('SH-0999');
    expect(api.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: '1:o1' }));
  });
  it('keeps the loaded rows when Load more fails', async () => {
    api.listOrders.mockResolvedValueOnce({ data: [order()], page: { cursor: '1:o1' } }).mockRejectedValueOnce(new StorefrontApiError('HTTP_500', 'boom', 500));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Could not load more orders')).toBeInTheDocument();
    expect(screen.getByText('SH-1001')).toBeInTheDocument();
  });
  it('shows an error with a retry, not stale rows', async () => {
    api.listOrders.mockRejectedValueOnce(new StorefrontApiError('HTTP_500', 'boom', 500)).mockResolvedValueOnce({ data: [order()], page: { cursor: null } });
    show(); const u = userEvent.setup();
    expect(await screen.findByText('Storefront is having trouble')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('SH-1001')).toBeInTheDocument());
  });
  it('is an unmistakable "not available" card in demo mode and never calls the API', () => {
    session = sessionValue({ mode: 'demo' });
    show();
    expect(screen.getByText('Not available in the demo yet')).toBeInTheDocument();
    expect(api.listOrders).not.toHaveBeenCalled();
  });
});

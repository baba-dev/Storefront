import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../lib/api';
import { OnlineOrderDetail } from './OnlineOrderDetail';
import { detail, renderAt, sessionValue } from './test-support';

const api = vi.hoisted(() => ({ getOrder: vi.fn(), setStatus: vi.fn(), cancel: vi.fn(), confirmPayment: vi.fn() }));
let session: Record<string, unknown> = {};
vi.mock('../../api/live', () => ({ shopAdminApi: api }));
vi.mock('../../state/session', () => ({ useSession: () => session }));

const show = (over = {}, qc?: QueryClient) => { api.getOrder.mockResolvedValue(detail(over)); return renderAt(<OnlineOrderDetail />, { path: '/online-orders/o1', route: '/online-orders/:id', qc }); };
beforeEach(() => { session = sessionValue(); Object.values(api).forEach((f) => f.mockReset()); });

describe('Online order detail', () => {
  it('shows items, totals, contact links, address and payment state', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Order SH-1001' })).toBeInTheDocument();
    expect(screen.getByText('Blue mug')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /\+91 98765 43210/ })).toHaveAttribute('href', 'tel:+919876543210');
    expect(screen.getByRole('link', { name: /asha@example.com/ })).toHaveAttribute('href', 'mailto:asha@example.com');
    expect(screen.getByText(/12 MG Road/)).toBeInTheDocument();
    expect(screen.getAllByText('Awaiting payment confirmation').length).toBeGreaterThan(0);
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Order progress' })).toBeInTheDocument();
  });
  it('offers only the next step the server allows, per fulfilment', async () => {
    api.setStatus.mockResolvedValue(detail({ status: 'confirmed' }));
    show({ fulfilment: 'pickup', status: 'packed' });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Mark ready for pickup' }));
    expect(api.setStatus).toHaveBeenCalledWith('o1', 'ready');
    expect(screen.queryByRole('button', { name: /Mark as shipped/ })).not.toBeInTheDocument();
  });
  it('INVALID_STATUS_TRANSITION explains the order changed and refetches', async () => {
    api.setStatus.mockRejectedValue(new StorefrontApiError('INVALID_STATUS_TRANSITION', 'That status change is not allowed for this order.', 409));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Accept order' }));
    expect(await screen.findByText(/changed somewhere else/)).toBeInTheDocument();
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledTimes(2));
  });
  it('shows amounts in the order\'s own currency', async () => {
    show({ currency: 'USD', totalMinor: 9000 });
    expect((await screen.findAllByText(/\$90\.00|US\$90\.00/)).length).toBeGreaterThan(0);
  });
  it('a delivery order is shipped, not made ready', async () => {
    show({ status: 'packed' });
    expect(await screen.findByRole('button', { name: 'Mark as shipped' })).toBeInTheDocument();
  });
});

describe('Confirm payment dialog', () => {
  const open = async () => { const u = userEvent.setup(); await u.click(await screen.findByRole('button', { name: 'Confirm payment' })); return { u, dialog: await screen.findByRole('dialog', { name: 'Confirm payment' }) }; };
  it('keeps submit disabled until a method is chosen', async () => {
    show(); const { u, dialog } = await open();
    const submit = within(dialog).getByRole('button', { name: 'Confirm payment' });
    expect(submit).toBeDisabled();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    expect(submit).toBeEnabled();
  });
  it('offers exactly the methods the endpoint accepts', async () => {
    show(); const { dialog } = await open();
    expect(within(dialog).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual(['manual_upi', 'cash']);
  });
  it('sends ONE request on a double click, with the idempotency key and reference', async () => {
    let finish!: (o: unknown) => void;
    api.confirmPayment.mockReturnValue(new Promise((r) => { finish = r; }));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.type(within(dialog).getByRole('textbox', { name: /Reference/ }), 'UTR123');
    await u.dblClick(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    expect(api.confirmPayment).toHaveBeenCalledTimes(1);
    expect(api.confirmPayment).toHaveBeenCalledWith('o1', { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/), method: 'manual_upi', reference: 'UTR123' });
    expect(within(dialog).getByRole('button', { name: /^Confirm payment$/ })).toBeDisabled();
    await act(async () => { finish(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it('says "Payment confirmed" and links to the sale only after success', async () => {
    api.confirmPayment.mockResolvedValue(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' }));
    show(); const { u, dialog } = await open();
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    await u.click(within(dialog).getByRole('radio', { name: /Cash/ }));
    expect(within(dialog).getByText(/not part of any drawer's expected cash/i)).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    expect((await screen.findAllByText('Payment confirmed')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('link', { name: /View the sale/ })).toHaveAttribute('href', '/orders/sale1');
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
  });
  it('on a lost response says the result is unknown, refetches, reuses the key for a retry and rotates it when the request changes', async () => {
    api.confirmPayment.mockRejectedValue(new StorefrontApiError('NETWORK_UNAVAILABLE', 'x', 0));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    const go = () => u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    await go(); await waitFor(() => expect(within(dialog).getByText('Payment result unknown')).toBeInTheDocument());
    expect(within(dialog).getByText(/safe to try again/i)).toBeInTheDocument();
    expect(within(dialog).queryByText('Payment was not confirmed')).not.toBeInTheDocument();
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledTimes(2)); // the order is refetched to see what the server did
    await go(); await waitFor(() => expect(api.confirmPayment).toHaveBeenCalledTimes(2));
    const [a, b] = api.confirmPayment.mock.calls.map((c) => c[1].idempotencyKey);
    expect(a).toBe(b);
    await u.click(within(dialog).getByRole('radio', { name: /Cash/ })); await go();
    await waitFor(() => expect(api.confirmPayment).toHaveBeenCalledTimes(3));
    expect(api.confirmPayment.mock.calls[2]![1].idempotencyKey).not.toBe(a);
  });
  it('ALREADY_PAID links to the existing sale and is never shown as a fresh success', async () => {
    api.confirmPayment.mockRejectedValue(new StorefrontApiError('ALREADY_PAID', 'Payment is already confirmed for this order.', 409, ['sale-77']));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    expect(await within(dialog).findByText('This order was already marked as paid')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'View the existing sale' })).toHaveAttribute('href', '/orders/sale-77');
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
  });
  it('closes on Escape and returns focus to the button that opened it', async () => {
    show(); const { u } = await open();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Confirm payment' })).toHaveFocus();
  });
  it('is not offered once payment is confirmed', async () => {
    show({ paymentState: 'confirmed', orderId: 's1', status: 'confirmed' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
  });
  it('is not offered for a cancelled order, which has no actions at all', async () => {
    show({ status: 'cancelled' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept order|Mark/ })).not.toBeInTheDocument();
    expect(screen.getByText(/this order is cancelled/)).toBeInTheDocument();
  });
  it('says no payment was confirmed, not that none was taken, for a cancelled order', async () => {
    show({ status: 'cancelled' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.getByText('No payment was confirmed.')).toBeInTheDocument();
    expect(screen.queryByText(/No payment was taken/)).not.toBeInTheDocument();
  });
  it('ORDER_CANCELLED shows the server message and refetches', async () => {
    api.confirmPayment.mockRejectedValue(new StorefrontApiError('ORDER_CANCELLED', 'This order was cancelled. Payment cannot be confirmed.', 409));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    expect(await within(dialog).findByText('This order was cancelled. Payment cannot be confirmed.')).toBeInTheDocument();
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledTimes(2));
  });
  it('never uses "paid" or "payment received" before payment is confirmed', async () => {
    show(); const { dialog } = await open();
    expect(dialog.textContent).not.toMatch(/\bpaid\b|payment received/i);
    expect(document.body.textContent).not.toMatch(/\bpaid\b|payment received/i);
  });
  it('a failed refetch keeps the dialog open with the ALREADY_PAID sale link', async () => {
    api.confirmPayment.mockRejectedValue(new StorefrontApiError('ALREADY_PAID', 'x', 409, ['sale-77']));
    show(); const { u, dialog } = await open();
    api.getOrder.mockRejectedValue(new StorefrontApiError('HTTP_500', 'boom', 500));
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Could not refresh this order')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Confirm payment' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'View the existing sale' })).toHaveAttribute('href', '/orders/sale-77');
  });
  it('refreshes sales and report data after a confirm', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    api.confirmPayment.mockResolvedValue(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' }));
    show({}, qc); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['orders'] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['report'] });
  });
  it('moves focus to the page top once the opener is gone', async () => {
    api.confirmPayment.mockResolvedValue(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' }));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment' }));
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement?.contains(screen.getByRole('heading', { name: 'Order SH-1001' }))).toBe(true);
  });
});

describe('Cancel order dialog', () => {
  it('is hidden after payment is confirmed', async () => {
    show({ paymentState: 'confirmed', orderId: 'sale1', status: 'confirmed' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });
  it('is hidden for an order whose sale exists even if the state looks awaiting', async () => {
    show({ orderId: 'sale1' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });
  it('warns only for a completed order that cancelling puts its items back in stock', async () => {
    const warning = /This order is marked completed\. Cancelling puts its items back in stock; only do that if the goods were not handed over\./;
    show({ status: 'completed' }); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    expect(await within(await screen.findByRole('dialog', { name: 'Cancel this order' })).findByText(warning)).toBeInTheDocument();
  });
  it('does not show the completed-order warning for an order still in progress', async () => {
    show({ status: 'packed' }); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this order' });
    expect(within(dialog).queryByText(/marked completed/)).not.toBeInTheDocument();
  });
  it('needs a reason, explains stock release and sends one request on a double click', async () => {
    let finish!: (o: unknown) => void;
    api.cancel.mockReturnValue(new Promise((r) => { finish = r; }));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel this order' });
    expect(dialog).toHaveTextContent(/stock held for it goes back on the shelf/i);
    const submit = within(dialog).getByRole('button', { name: 'Cancel order' });
    expect(submit).toBeDisabled();
    await u.type(within(dialog).getByRole('textbox', { name: /Reason/ }), '  Out of stock at the warehouse ');
    await u.dblClick(submit);
    expect(api.cancel).toHaveBeenCalledTimes(1);
    expect(api.cancel).toHaveBeenCalledWith('o1', 'Out of stock at the warehouse');
    await act(async () => { finish(detail({ status: 'cancelled' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await screen.findAllByText('Cancelled')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
  });
  it('refreshes stock data after a cancel', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    api.cancel.mockResolvedValue(detail({ status: 'cancelled' }));
    show({}, qc); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'no stock');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel order' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['inventory-full'] }));
    for (const k of ['inventory', 'movements', 'valuation']) expect(spy).toHaveBeenCalledWith({ queryKey: [k] });
  });
  it('a 5xx on cancel says the result is unknown, refetches and keeps the reason', async () => {
    api.cancel.mockRejectedValue(new StorefrontApiError('HTTP_503', 'down', 503));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'no stock');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel order' }));
    expect(await within(dialog).findByText('Cancel result unknown')).toBeInTheDocument();
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByRole('textbox', { name: /Reason/ })).toHaveValue('no stock');
  });
  it('explains when payment was confirmed in the meantime', async () => {
    api.cancel.mockRejectedValue(new StorefrontApiError('ALREADY_PAID', 'Payment is already confirmed. Use the returns flow instead.', 409));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Cancel order' }));
    const dialog = await screen.findByRole('dialog');
    await u.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'changed mind');
    await u.click(within(dialog).getByRole('button', { name: 'Cancel order' }));
    expect(await within(dialog).findByText('Payment was confirmed in the meantime')).toBeInTheDocument();
  });
});

describe('Online order detail in demo mode', () => {
  it('shows the not-available card and never calls the API', () => {
    session = sessionValue({ mode: 'demo' });
    renderAt(<OnlineOrderDetail />, { path: '/online-orders/o1', route: '/online-orders/:id' });
    expect(screen.getByText('Not available in the demo yet')).toBeInTheDocument();
    expect(api.getOrder).not.toHaveBeenCalled();
  });
});

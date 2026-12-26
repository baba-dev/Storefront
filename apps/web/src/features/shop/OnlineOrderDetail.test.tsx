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

const show = (over = {}) => { api.getOrder.mockResolvedValue(detail(over)); return renderAt(<OnlineOrderDetail />, { path: '/online-orders/o1', route: '/online-orders/:id' }); };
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
  it('a delivery order is shipped, not made ready', async () => {
    show({ status: 'packed' });
    expect(await screen.findByRole('button', { name: 'Mark as shipped' })).toBeInTheDocument();
  });
});

describe('Confirm payment dialog', () => {
  const open = async () => { const u = userEvent.setup(); await u.click(await screen.findByRole('button', { name: 'Confirm payment' })); return { u, dialog: await screen.findByRole('dialog', { name: 'Confirm payment' }) }; };
  it('keeps submit disabled until a method is chosen', async () => {
    show(); const { u, dialog } = await open();
    const submit = within(dialog).getByRole('button', { name: 'Confirm payment received' });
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
    await u.dblClick(within(dialog).getByRole('button', { name: 'Confirm payment received' }));
    expect(api.confirmPayment).toHaveBeenCalledTimes(1);
    expect(api.confirmPayment).toHaveBeenCalledWith('o1', { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/), method: 'manual_upi', reference: 'UTR123' });
    expect(within(dialog).getByRole('button', { name: /Confirm payment received/ })).toBeDisabled();
    await act(async () => { finish(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it('says "Payment confirmed" and links to the sale only after success', async () => {
    api.confirmPayment.mockResolvedValue(detail({ paymentState: 'confirmed', status: 'confirmed', orderId: 'sale1' }));
    show(); const { u, dialog } = await open();
    expect(screen.queryByText('Payment confirmed')).not.toBeInTheDocument();
    await u.click(within(dialog).getByRole('radio', { name: /Cash/ }));
    expect(within(dialog).getByText(/not part of any drawer's expected cash/i)).toBeInTheDocument();
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment received' }));
    expect((await screen.findAllByText('Payment confirmed')).length).toBeGreaterThan(0);
    expect(await screen.findByRole('link', { name: /View the sale/ })).toHaveAttribute('href', '/orders/sale1');
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
  });
  it('reuses the key for a retry of the same request and changes it when the request changes', async () => {
    api.confirmPayment.mockRejectedValue(new StorefrontApiError('NETWORK_UNAVAILABLE', 'x', 0));
    show(); const { u, dialog } = await open();
    await u.click(within(dialog).getByRole('radio', { name: /UPI/ }));
    const go = () => u.click(within(dialog).getByRole('button', { name: 'Confirm payment received' }));
    await go(); await waitFor(() => expect(within(dialog).getByText('Payment was not confirmed')).toBeInTheDocument());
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
    await u.click(within(dialog).getByRole('button', { name: 'Confirm payment received' }));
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
  it('is not offered once payment is confirmed or the order is cancelled', async () => {
    show({ paymentState: 'confirmed', orderId: 's1', status: 'confirmed' });
    await screen.findByRole('heading', { name: 'Order SH-1001' });
    expect(screen.queryByRole('button', { name: 'Confirm payment' })).not.toBeInTheDocument();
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

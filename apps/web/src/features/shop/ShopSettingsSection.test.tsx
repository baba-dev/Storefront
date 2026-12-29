import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@storefront/ui';
import { StorefrontApiError } from '../../lib/api';
import { ShopSettingsSection } from './ShopSettingsSection';
import { setDemoOutlet } from '../../state/demo-outlet';
import { sessionValue } from './test-support';

const api = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }));
let session: Record<string, unknown> = {};
vi.mock('../../api/live', () => ({ shopAdminApi: api }));
vi.mock('../../state/session', () => ({ useSession: () => session }));

const settings = (over = {}) => ({ enabled: false, storeId: 's1', deliveryFeeMinor: 4000, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true,
  upiId: 'toys@okbank', upiPayee: 'Toy Shop', heroTitle: '', heroTagline: '', contactText: 'Call us', policyText: 'No returns on sale items', lowStockThreshold: 3, updatedAt: 100, ...over });
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><ShopSettingsSection /></ToastProvider></QueryClientProvider>);
const saveBtn = () => screen.getByRole('button', { name: 'Save shop settings' });
beforeEach(() => { setDemoOutlet(null); session = sessionValue(); api.getSettings.mockReset(); api.saveSettings.mockReset(); api.getSettings.mockResolvedValue(settings()); });

describe('Shop settings section', () => {
  it('shows saved values, with money in major units', async () => {
    show();
    expect(await screen.findByLabelText('UPI id')).toHaveValue('toys@okbank');
    expect(screen.getByLabelText('Payee name')).toHaveValue('Toy Shop');
    expect(screen.getByLabelText(/Delivery fee/)).toHaveValue('40.00');
  });
  it('explains that a closed shop takes no orders and offers no public link', async () => {
    show();
    expect(await screen.findByText(/Your shop is closed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy shop link' })).not.toBeInTheDocument();
  });
  it('shows the public /shop link with a copy button when enabled', async () => {
    api.getSettings.mockResolvedValue(settings({ enabled: true }));
    show(); const u = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    expect(await screen.findByText(`${window.location.origin}/shop`)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Copy shop link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/shop`);
  });
  it('saves amounts as integer minor units and blank free-over as null', async () => {
    api.saveSettings.mockImplementation(async (b) => ({ ...b, updatedAt: 200 }));
    show(); const u = userEvent.setup();
    const fee = await screen.findByLabelText(/Delivery fee/);
    await u.clear(fee); await u.type(fee, '50.5');
    await u.click(screen.getByRole('switch', { name: 'Shop is open' }));
    await u.click(saveBtn());
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings.mock.calls[0]![0]).toEqual({ enabled: true, storeId: 's1', deliveryFeeMinor: 5050, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true,
      upiId: 'toys@okbank', upiPayee: 'Toy Shop', heroTitle: '', heroTagline: '', contactText: 'Call us', policyText: 'No returns on sale items', lowStockThreshold: 3 });
  });
  it('saves the headline and tagline shoppers see first', async () => {
    api.saveSettings.mockImplementation(async (b) => ({ ...b, updatedAt: 200 }));
    show(); const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Headline'), 'Play more');
    await u.type(screen.getByLabelText('Tagline'), 'Toys that last');
    await u.click(saveBtn());
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings.mock.calls[0]![0]).toMatchObject({ heroTitle: 'Play more', heroTagline: 'Toys that last' });
  });
  it('keeps focus on the page after saving, on the status message', async () => {
    api.saveSettings.mockImplementation(async (b) => ({ ...b, updatedAt: 200 }));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('switch', { name: 'Shop is open' }));
    await u.click(saveBtn());
    await waitFor(() => expect(screen.getByText('No unsaved changes')).toHaveFocus());
  });
  it('sends the free-delivery threshold when set', async () => {
    api.saveSettings.mockImplementation(async (b) => ({ ...b, updatedAt: 200 }));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('switch', { name: 'Free delivery over an amount' }));
    await u.type(screen.getByLabelText(/Free delivery over \(INR\)/), '500');
    await u.click(saveBtn());
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalled());
    expect(api.saveSettings.mock.calls[0]![0]).toMatchObject({ freeDeliveryOverMinor: 50000 });
  });
  it('only promises a link and a copyable id, not a QR code', async () => {
    show();
    expect(await screen.findByLabelText('UPI id')).toHaveAccessibleDescription('Shoppers are shown a link to pay this id.');
  });
  it('turns UPI off by sending no UPI id or payee', async () => {
    api.saveSettings.mockImplementation(async (b) => ({ ...b, updatedAt: 200 }));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('switch', { name: 'Accept UPI' }));
    await u.click(saveBtn());
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalled());
    expect(api.saveSettings.mock.calls[0]![0]).toMatchObject({ upiId: null, upiPayee: null });
  });
  it('surfaces SHOP_ALREADY_ENABLED in plain words and keeps the form', async () => {
    api.saveSettings.mockRejectedValue(new StorefrontApiError('SHOP_ALREADY_ENABLED', 'Another shop is already enabled on this deployment.', 409));
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('switch', { name: 'Shop is open' }));
    await u.click(saveBtn());
    expect(await screen.findByText(/another shop is already enabled on this deployment/i)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Shop is open' })).toBeChecked();
  });
  it('rejects a UPI id that cannot be one, before asking the server', async () => {
    show(); const u = userEvent.setup();
    const id = await screen.findByLabelText('UPI id');
    await u.clear(id); await u.type(id, 'not an id');
    expect(await screen.findByText(/like name@bank/i)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
  });
  it('rejects an invalid amount', async () => {
    show(); const u = userEvent.setup();
    const fee = await screen.findByLabelText(/Delivery fee/);
    await u.clear(fee); await u.type(fee, '4o');
    expect(await screen.findByText(/amount like/i)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
  });
  it('will not open a shop that cannot take any order', async () => {
    show(); const u = userEvent.setup();
    await u.click(await screen.findByRole('switch', { name: 'Shop is open' }));
    await u.click(screen.getByRole('switch', { name: 'Accept UPI' }));
    await u.click(screen.getByRole('switch', { name: 'Cash on delivery' }));
    await u.click(screen.getByRole('switch', { name: 'Pickup in store' }));
    expect(screen.getByText(/Turn on at least one/)).toBeInTheDocument();
    expect(saveBtn()).toBeDisabled();
  });
  it('mirrors the server length limits', async () => {
    show();
    expect(await screen.findByLabelText('Payee name')).toHaveAttribute('maxlength', '80');
    expect(screen.getByLabelText('Contact and pickup details')).toHaveAttribute('maxlength', '2000');
    expect(screen.getByLabelText('Shop policies')).toHaveAttribute('maxlength', '8000');
  });
  it('is a not-available card in the demo and never calls the API', () => {
    session = sessionValue({ mode: 'demo' });
    show();
    expect(screen.getByText('Not available in the demo yet')).toBeInTheDocument();
    expect(api.getSettings).not.toHaveBeenCalled();
  });

  it('shows a read-only form in a demo outlet: every control disabled, no Save, a demo notice and the demo shop link', async () => {
    session = sessionValue({ mode: 'demo' }); setDemoOutlet('toys');
    api.getSettings.mockResolvedValue(settings({ enabled: true }));
    show();
    await screen.findByText(/changes are not kept/i);
    expect(screen.queryByRole('button', { name: 'Save shop settings' })).toBeNull();
    for (const box of screen.getAllByRole('switch')) expect(box).toBeDisabled();
    for (const field of screen.getAllByRole('textbox')) expect(field).toBeDisabled();
    expect(screen.getByRole('link', { name: /open the demo shop/i })).toHaveAttribute('href', '/shop/demo/toys');
    expect(api.saveSettings).not.toHaveBeenCalled();
  });
});

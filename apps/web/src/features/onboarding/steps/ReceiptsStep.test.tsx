import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../../lib/api';
import type { Organization, Store } from '../../../api';
import { ReceiptsStep } from './ReceiptsStep';

const org: Organization = { id: 'o1', name: 'Acme', currency: 'INR', locale: 'en-IN' };
const stores: Store[] = [{ id: 's1', name: 'Main', active: true, address: null }];
const setup = () => {
  const api = { updateOrganization: vi.fn(async () => org), updateStore: vi.fn(async () => stores[0]!), uploadLogo: vi.fn() };
  const onFinish = vi.fn(); const onChanged = vi.fn();
  render(<MemoryRouter><ReceiptsStep api={api as never} organization={org} stores={stores} onFinish={onFinish} onChanged={onChanged} resize={async (f) => f} /></MemoryRouter>);
  return { api, onFinish, onChanged };
};

describe('ReceiptsStep', () => {
  it('saves the store address', async () => {
    const user = userEvent.setup(); const { api, onChanged } = setup();
    await user.type(screen.getByLabelText('Store address'), '12 Market Road\nDubai');
    await user.click(screen.getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(api.updateStore).toHaveBeenCalledWith('s1', { address: '12 Market Road\nDubai' }));
    expect(onChanged).toHaveBeenCalled();
  });
  it('explains calmly when logo storage is unavailable and still saves the rest', async () => {
    const user = userEvent.setup(); const { api } = setup();
    api.uploadLogo.mockRejectedValueOnce(new StorefrontApiError('STORAGE_UNAVAILABLE', 'no storage', 503));
    await user.upload(screen.getByLabelText('Logo image'), new File(['x'], 'logo.png', { type: 'image/png' }));
    expect(await screen.findByText(/Logo uploads aren't available on this server yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    await waitFor(() => expect(api.updateOrganization).toHaveBeenCalledWith(expect.objectContaining({ receiptTemplate: expect.anything() })));
  });
  it('finishes from the footer and points to the settings tab', async () => {
    const user = userEvent.setup(); const { onFinish } = setup();
    expect(screen.getByRole('link', { name: 'Settings → Receipts' })).toHaveAttribute('href', '/settings?tab=receipt');
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});

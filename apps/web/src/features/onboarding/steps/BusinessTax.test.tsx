import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../../lib/api';
import type { Organization, Store } from '../../../api';
import { BusinessStep } from './BusinessStep';
import { TaxStep } from './TaxStep';

const org: Organization = { id: 'o1', name: 'Acme', currency: 'INR', locale: 'en-IN' };
const store: Store = { id: 's1', name: 'Acme Main', active: true };
const mkApi = () => ({ updateOrganization: vi.fn(async () => org), updateStore: vi.fn(async () => store) });
const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('BusinessStep', () => {
  it('prefills names and shows the currency as locked', () => {
    wrap(<BusinessStep api={mkApi() as never} organization={org} store={store} onDone={vi.fn()} />);
    expect(screen.getByLabelText(/Business name/)).toHaveValue('Acme');
    expect(screen.getByLabelText(/Store name/)).toHaveValue('Acme Main');
    expect(screen.getByLabelText(/Currency/)).toBeDisabled();
    expect(screen.getByText(/Fixed after registration/)).toBeInTheDocument();
    expect(screen.getByTestId('where-to-change')).toBeInTheDocument();
  });
  it('saves trimmed business and store names, then continues', async () => {
    const api = mkApi(); const onDone = vi.fn(); const user = userEvent.setup();
    wrap(<BusinessStep api={api as never} organization={org} store={store} onDone={onDone} />);
    await user.clear(screen.getByLabelText(/Business name/)); await user.type(screen.getByLabelText(/Business name/), '  Baba Builds ');
    await user.clear(screen.getByLabelText(/Store name/)); await user.type(screen.getByLabelText(/Store name/), ' Baba Builds Dubai  ');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(api.updateOrganization).toHaveBeenCalledWith({ name: 'Baba Builds' });
    expect(api.updateStore).toHaveBeenCalledWith('s1', { name: 'Baba Builds Dubai' });
  });
  it('does not touch the store when its name is unchanged', async () => {
    const api = mkApi(); const user = userEvent.setup();
    wrap(<BusinessStep api={api as never} organization={org} store={store} onDone={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(api.updateOrganization).toHaveBeenCalled());
    expect(api.updateStore).not.toHaveBeenCalled();
  });
  it('blocks continuing with an empty business name', async () => {
    const user = userEvent.setup();
    wrap(<BusinessStep api={mkApi() as never} organization={org} store={store} onDone={vi.fn()} />);
    await user.clear(screen.getByLabelText(/Business name/));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });
});

describe('TaxStep', () => {
  const setup = (api = mkApi(), onDone = vi.fn()) => { wrap(<TaxStep api={api as never} organization={org} onDone={onDone} onBack={vi.fn()} />); return { api, onDone }; };
  it('converts a fractional percent to basis points and saves every tax field', async () => {
    const user = userEvent.setup(); const { api, onDone } = setup();
    await user.clear(screen.getByLabelText(/Default tax rate/)); await user.type(screen.getByLabelText(/Default tax rate/), '18.5');
    await user.click(screen.getByRole('switch', { name: /include tax/ }));
    await user.type(screen.getByLabelText(/Tax ID/), ' 29ABCDE1234F1Z5 ');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.updateOrganization).toHaveBeenCalledWith({ defaultTaxRateBps: 1850, taxInclusive: true, cashRoundingMinor: 0, taxId: '29ABCDE1234F1Z5', fiscalYearStartMonth: 4 });
  });
  it('saves an empty tax ID as null and a rounding step in minor units', async () => {
    const user = userEvent.setup(); const { api } = setup();
    await user.type(screen.getByLabelText(/Cash rounding step/), '0.05');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(api.updateOrganization).toHaveBeenCalled());
    expect(api.updateOrganization).toHaveBeenCalledWith(expect.objectContaining({ taxId: null, cashRoundingMinor: 5 }));
  });
  it('rejects a rate above 100 without calling the API', async () => {
    const user = userEvent.setup(); const { api } = setup();
    await user.clear(screen.getByLabelText(/Default tax rate/)); await user.type(screen.getByLabelText(/Default tax rate/), '101');
    expect(screen.getByText('Enter a rate from 0 to 100')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(api.updateOrganization).not.toHaveBeenCalled();
  });
  it('stays on the step and keeps input when the save fails', async () => {
    const api = mkApi(); api.updateOrganization.mockRejectedValueOnce(new StorefrontApiError('SERVICE_UNAVAILABLE', 'down', 503));
    const user = userEvent.setup(); const { onDone } = setup(api);
    await user.clear(screen.getByLabelText(/Default tax rate/)); await user.type(screen.getByLabelText(/Default tax rate/), '12');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Default tax rate/)).toHaveValue('12');
  });
});

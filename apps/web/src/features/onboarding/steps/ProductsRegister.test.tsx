import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../../lib/api';
import type { Register } from '../../../api';
import { ProductsStep } from './ProductsStep';
import { RegisterStep } from './RegisterStep';

const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('ProductsStep', () => {
  const setup = (over: { currency?: string; locale?: string; hasProducts?: boolean } = {}) => {
    const api = { createProduct: vi.fn(async (_body: unknown) => ({ id: 'p1' })) }; const onDone = vi.fn(); const onChanged = vi.fn();
    wrap(<ProductsStep api={api as never} currency={over.currency ?? 'INR'} locale={over.locale ?? 'en-IN'} storeId="s1" hasProducts={over.hasProducts ?? false} onDone={onDone} onBack={vi.fn()} onChanged={onChanged} />);
    return { api, onDone, onChanged };
  };
  it('adds one product with the price in minor units and a generated SKU', async () => {
    const user = userEvent.setup(); const { api, onChanged } = setup();
    await user.type(screen.getByLabelText(/Product name/), 'Mug'); await user.type(screen.getByLabelText(/^Price/), '8.50');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(await screen.findByText(/Added Mug/)).toBeInTheDocument();
    const body = api.createProduct.mock.calls[0]![0] as { name: string; variants: { priceMinor: number; sku: string; barcode: string | null; currency: string }[] };
    expect(body.name).toBe('Mug');
    expect(body.variants[0]).toMatchObject({ priceMinor: 850, currency: 'INR', barcode: null });
    expect(body.variants[0]!.sku).toMatch(/^SKU-[A-Z0-9]{6}$/);
    expect(onChanged).toHaveBeenCalled();
  });
  it('parses zero-decimal currencies as whole units', async () => {
    const user = userEvent.setup(); const { api } = setup({ currency: 'JPY', locale: 'ja-JP' });
    await user.type(screen.getByLabelText(/Product name/), 'Tote'); await user.type(screen.getByLabelText(/^Price/), '500');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    await waitFor(() => expect(api.createProduct).toHaveBeenCalled());
    expect((api.createProduct.mock.calls[0]![0] as { variants: { priceMinor: number }[] }).variants[0]!.priceMinor).toBe(500);
  });
  it('blocks an invalid price and never calls the API', async () => {
    const user = userEvent.setup(); const { api } = setup();
    await user.type(screen.getByLabelText(/Product name/), 'Mug'); await user.type(screen.getByLabelText(/^Price/), 'abc');
    expect(screen.getByRole('button', { name: 'Add product' })).toBeDisabled();
    expect(api.createProduct).not.toHaveBeenCalled();
  });
  it('lets the owner skip without any API call', async () => {
    const user = userEvent.setup(); const { api, onDone } = setup();
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(onDone).toHaveBeenCalledTimes(1); expect(api.createProduct).not.toHaveBeenCalled();
  });
  it('keeps the form and shows the message when the save fails', async () => {
    const user = userEvent.setup(); const { api, onDone } = setup();
    api.createProduct.mockRejectedValueOnce(new StorefrontApiError('SERVICE_UNAVAILABLE', 'down', 503));
    await user.type(screen.getByLabelText(/Product name/), 'Mug'); await user.type(screen.getByLabelText(/^Price/), '8.50');
    await user.click(screen.getByRole('button', { name: 'Add product' }));
    expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Product name/)).toHaveValue('Mug'); expect(onDone).not.toHaveBeenCalled();
  });
});

describe('RegisterStep', () => {
  const register: Register = { id: 'r1', storeId: 's1', name: 'Front counter', active: true };
  const setup = (currency = 'INR', locale = 'en-IN') => {
    const api = { updateRegister: vi.fn(async () => register), openSession: vi.fn(async () => ({ id: 'sess' })) }; const onOpened = vi.fn();
    wrap(<RegisterStep api={api as never} register={register} currency={currency} locale={locale} onOpened={onOpened} onBack={vi.fn()} />);
    return { api, onOpened };
  };
  it('opens the shift with the counted cash in minor units, without renaming an unchanged register', async () => {
    const user = userEvent.setup(); const { api, onOpened } = setup();
    await user.clear(screen.getByLabelText(/Opening cash/)); await user.type(screen.getByLabelText(/Opening cash/), '3000');
    await user.click(screen.getByRole('button', { name: /Open register/ }));
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    expect(api.openSession).toHaveBeenCalledWith({ registerId: 'r1', openingCashMinor: 300000 });
    expect(api.updateRegister).not.toHaveBeenCalled();
  });
  it('renames the register only when the name changed', async () => {
    const user = userEvent.setup(); const { api } = setup();
    await user.clear(screen.getByLabelText(/Register name/)); await user.type(screen.getByLabelText(/Register name/), 'Till 1');
    await user.click(screen.getByRole('button', { name: /Open register/ }));
    await waitFor(() => expect(api.openSession).toHaveBeenCalled());
    expect(api.updateRegister).toHaveBeenCalledWith('r1', { name: 'Till 1' });
  });
  it('parses zero-decimal opening cash', async () => {
    const user = userEvent.setup(); const { api } = setup('JPY', 'ja-JP');
    await user.clear(screen.getByLabelText(/Opening cash/)); await user.type(screen.getByLabelText(/Opening cash/), '10000');
    await user.click(screen.getByRole('button', { name: /Open register/ }));
    await waitFor(() => expect(api.openSession).toHaveBeenCalledWith({ registerId: 'r1', openingCashMinor: 10000 }));
  });
  it('stays on the step when opening fails', async () => {
    const user = userEvent.setup(); const { api, onOpened } = setup();
    api.openSession.mockRejectedValueOnce(new StorefrontApiError('SESSION_EXISTS', 'A shift is already open', 409));
    await user.click(screen.getByRole('button', { name: /Open register/ }));
    expect(await screen.findByText(/already open/)).toBeInTheDocument(); expect(onOpened).not.toHaveBeenCalled();
  });
});

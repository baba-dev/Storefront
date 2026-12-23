import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFlag } from './progress';
import { Setup } from './Setup';

const reg = { id: 'r1', storeId: 's1', name: 'Front counter', active: true };
const api = {
  listRegisters: vi.fn(async () => [reg]), listAllProducts: vi.fn(async (): Promise<unknown[]> => []), activeSession: vi.fn(async (): Promise<unknown> => null),
  updateOrganization: vi.fn(async () => ({})), updateStore: vi.fn(async () => ({})), updateRegister: vi.fn(async () => reg), createProduct: vi.fn(async (_b: unknown) => ({})), openSession: vi.fn(async () => ({ id: 'sess' })),
  uploadLogo: vi.fn(),
};
const refresh = vi.fn(async () => undefined);
let session: Record<string, unknown>;
vi.mock('../../state/session', () => ({ useSession: () => session }));
const base = () => ({ api, refresh, mode: 'live', workspace: { storeId: 's1', registerId: null }, me: { role: 'owner', user: { name: 'Olive Owner', email: 'o@x.test', emailVerified: false }, organization: { id: 'o1', name: 'Acme', currency: 'INR', locale: 'en-IN' }, stores: [{ id: 's1', name: 'Acme Main', active: true }] } });
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const view = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/setup']}><Routes><Route path="/setup" element={<Setup />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
beforeEach(() => { session = base(); api.listAllProducts.mockResolvedValue([]); api.activeSession.mockResolvedValue(null); vi.clearAllMocks(); });

describe('Setup (guided onboarding)', () => {
  it('starts on the business step for a fresh owner and greets by first name', async () => {
    view();
    expect(await screen.findByRole('heading', { name: "Let's make it yours" })).toBeInTheDocument();
    expect(screen.getByText(/Olive/)).toBeInTheDocument();
  });
  it('resumes at the register step when products already exist', async () => {
    api.listAllProducts.mockResolvedValue([{ id: 'p1' }]); view();
    expect(await screen.findByRole('heading', { name: 'Open your register' })).toBeInTheDocument();
  });
  it('resumes at ready when a shift is already open', async () => {
    api.activeSession.mockResolvedValue({ id: 'sess' }); view();
    expect(await screen.findByRole('heading', { name: "You're ready to sell" })).toBeInTheDocument();
  });
  it('walks business → tax → products(skip) → register → ready without finishing early', async () => {
    const user = userEvent.setup(); view();
    await screen.findByRole('heading', { name: "Let's make it yours" });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'Tax and rounding' });
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: 'What do you sell?' });
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await screen.findByRole('heading', { name: 'Open your register' });
    await user.click(screen.getByRole('button', { name: 'Open register' }));
    expect(await screen.findByRole('heading', { name: "You're ready to sell" })).toBeInTheDocument();
    expect(readFlag('o1')).toBeNull();
  });
  it('rings the first sale: stores finished and goes to the register', async () => {
    api.activeSession.mockResolvedValue({ id: 'sess' }); const user = userEvent.setup(); view();
    await user.click(await screen.findByRole('button', { name: 'Ring your first sale' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/pos'));
    expect(readFlag('o1')).toBe('finished'); expect(refresh).toHaveBeenCalled();
  });
  it('skips the whole setup from the header', async () => {
    const user = userEvent.setup(); view();
    await user.click(await screen.findByRole('button', { name: 'Skip setup' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/'));
    expect(readFlag('o1')).toBe('skipped');
  });
  it('opens the optional receipts step from the ready screen', async () => {
    api.activeSession.mockResolvedValue({ id: 'sess' }); const user = userEvent.setup(); view();
    await user.click(await screen.findByRole('button', { name: /Polish your receipts/ }));
    expect(await screen.findByRole('heading', { name: 'Make your receipts yours' })).toBeInTheDocument();
  });
  it('does not spin forever when the store has no register: offers Settings and Skip', async () => {
    api.listRegisters.mockResolvedValueOnce([]); view();
    expect(await screen.findByText(/couldn't find a register/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings → Stores & registers' })).toHaveAttribute('href', '/settings?tab=stores');
    expect(screen.queryByText('Loading setup…')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Skip setup' }));
    await waitFor(() => expect(readFlag('o1')).toBe('skipped'));
  });
  it('offers Settings and Skip when the business has no store', async () => {
    session = { ...base(), me: { ...(base().me as object), stores: [] } }; view();
    expect(await screen.findByText(/couldn't find your store/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings → Stores & registers' })).toBeInTheDocument();
  });
  it('never shows setup in demo mode', async () => {
    session = { ...base(), mode: 'demo' }; view();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/pos'));
  });
});

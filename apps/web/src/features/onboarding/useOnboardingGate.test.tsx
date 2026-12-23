import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writeFlag } from './progress';
import { useOnboardingGate } from './useOnboardingGate';

const api = { listAllProducts: vi.fn(async (): Promise<unknown[]> => []), listOrders: vi.fn(async (): Promise<unknown[]> => []) };
let session: Record<string, unknown>;
vi.mock('../../state/session', () => ({ useSession: () => session }));
const owner = () => ({ api, mode: 'live', workspace: { storeId: 's1', registerId: null }, me: { role: 'owner', organization: { id: 'o1' } } });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const gate = () => renderHook(() => useOnboardingGate(), { wrapper });

beforeEach(() => { session = owner(); api.listAllProducts.mockResolvedValue([]); api.listOrders.mockResolvedValue([]); vi.clearAllMocks(); });

describe('useOnboardingGate', () => {
  it('is needed for a brand-new live owner, after loading', async () => {
    const { result } = gate();
    expect(result.current).toBe('loading');
    await waitFor(() => expect(result.current).toBe('needed'));
  });
  it('is done in demo mode and for non-owners, without querying', () => {
    session = { ...owner(), mode: 'demo' };
    expect(gate().result.current).toBe('done');
    session = { ...owner(), me: { role: 'manager', organization: { id: 'o1' } } };
    expect(gate().result.current).toBe('done');
    expect(api.listAllProducts).not.toHaveBeenCalled();
  });
  it('is done when a product or an order already exists', async () => {
    api.listAllProducts.mockResolvedValueOnce([{ id: 'p1' }]);
    const a = gate(); await waitFor(() => expect(a.result.current).toBe('done'));
    api.listOrders.mockResolvedValueOnce([{ id: 'x' }]);
    const b = gate(); await waitFor(() => expect(b.result.current).toBe('done'));
  });
  it('is done once the owner skipped or finished on this device', () => {
    writeFlag('o1', 'skipped');
    expect(gate().result.current).toBe('done');
  });
  it('never traps the owner when a check fails', async () => {
    api.listAllProducts.mockRejectedValueOnce(new Error('503'));
    const { result } = gate();
    await waitFor(() => expect(result.current).toBe('done'));
  });
});

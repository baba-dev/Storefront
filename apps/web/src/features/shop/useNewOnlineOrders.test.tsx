import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNewOnlineOrders } from './useNewOnlineOrders';
import { setDemoOutlet } from '../../state/demo-outlet';
import { order, sessionValue } from './test-support';

const api = vi.hoisted(() => ({ listOrders: vi.fn() }));
let session: Record<string, unknown> = {};
vi.mock('../../api/live', () => ({ shopAdminApi: api }));
vi.mock('../../state/session', () => ({ useSession: () => session }));
const wrap = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
beforeEach(() => { session = sessionValue(); setDemoOutlet(null); api.listOrders.mockReset(); });

describe('useNewOnlineOrders', () => {
  it('counts orders in status new', async () => {
    api.listOrders.mockResolvedValue({ data: [order(), order({ id: 'b' }), order({ id: 'c' })], page: { cursor: null } });
    const { result } = renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    await waitFor(() => expect(result.current.count).toBe(3));
    expect(api.listOrders).toHaveBeenCalledWith({ status: 'new', limit: 100 });
    expect(result.current.more).toBe(false);
  });
  it('flags when there are more than one page of new orders', async () => {
    api.listOrders.mockResolvedValue({ data: [order()], page: { cursor: 'x' } });
    const { result } = renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    await waitFor(() => expect(result.current.more).toBe(true));
  });
  it('counts a demo outlet with a shop, but never the classic demo', async () => {
    api.listOrders.mockResolvedValue({ data: [order(), order({ id: 'b' })], page: { cursor: null } });
    session = sessionValue({ mode: 'demo' });
    setDemoOutlet('classic');
    renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    await new Promise((r) => setTimeout(r, 30));
    expect(api.listOrders).not.toHaveBeenCalled();
    setDemoOutlet('toys');
    const { result } = renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    await waitFor(() => expect(result.current.count).toBe(2));
  });
  it('does not ask the server in the classic demo or without shop:manage', async () => {
    session = sessionValue({ mode: 'demo' });
    renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    session = sessionValue({ can: () => false });
    const { result } = renderHook(() => useNewOnlineOrders(), { wrapper: wrap });
    await new Promise((r) => setTimeout(r, 30));
    expect(api.listOrders).not.toHaveBeenCalled();
    expect(result.current.count).toBe(0);
  });
});

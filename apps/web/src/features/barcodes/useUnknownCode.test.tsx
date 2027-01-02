import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { useConnectivity } from '../../state/connectivity';
import { useUnknownCode } from './useUnknownCode';

let perms = new Set<string>();
vi.mock('../../state/session', () => ({ useSession: () => ({ can: (p: string) => perms.has(p) }) }));
const replay = vi.fn();
function Probe({ code, message }: { code: string; message: string }) { const report = useUnknownCode(replay); return <button onClick={() => report(code, message)}>miss</button>; }
const toasts = () => within(document.querySelector('.sf-toasts') as HTMLElement);
const setup = () => render(<AnnouncerProvider><ToastProvider><Probe code="4006381333931" message="No product found for 4006381333931." /></ToastProvider></AnnouncerProvider>);

beforeEach(() => { perms = new Set(); replay.mockReset(); useLinkPrompt.setState({ current: null }); useConnectivity.setState({ browserOnline: true, serviceReachable: true }); });

describe('useUnknownCode', () => {
  it('a manager gets the message with a Link… action that opens the link prompt and replays the scan once linked', async () => {
    perms = new Set(['catalog:write']); setup(); const u = userEvent.setup();
    await u.click(screen.getByText('miss'));
    expect(toasts().getByRole('alert')).toHaveTextContent('No product found');
    await u.click(screen.getByRole('button', { name: 'Link…' }));
    const req = useLinkPrompt.getState().current; expect(req?.code).toBe('4006381333931');
    act(() => req!.onLinked?.({ variantId: 'v1', role: 'main' })); await waitFor(() => expect(replay).toHaveBeenCalledWith('4006381333931'));
  });
  it('waits for the closing link sheet to leave the page before replaying the scan (an open dialog would swallow it)', async () => {
    perms = new Set(['catalog:write']); setup(); const u = userEvent.setup();
    await u.click(screen.getByText('miss')); await u.click(screen.getByRole('button', { name: 'Link…' }));
    const sheet = document.createElement('div'); sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); document.body.append(sheet);
    act(() => useLinkPrompt.getState().current!.onLinked?.({ variantId: 'v1', role: 'main' }));
    await new Promise((r) => setTimeout(r, 120)); expect(replay).not.toHaveBeenCalled();
    sheet.remove(); await waitFor(() => expect(replay).toHaveBeenCalledWith('4006381333931'));
  });
  it('does not replay a scan on a different page than the one it came from (it would ring up or count on the wrong screen)', async () => {
    perms = new Set(['catalog:write']); window.history.pushState({}, '', '/pos'); setup(); const u = userEvent.setup();
    await u.click(screen.getByText('miss')); await u.click(screen.getByRole('button', { name: 'Link…' }));
    window.history.pushState({}, '', '/products');
    act(() => useLinkPrompt.getState().current!.onLinked?.({ variantId: 'v1', role: 'main' }));
    await new Promise((r) => setTimeout(r, 150)); expect(replay).not.toHaveBeenCalled();
    window.history.pushState({}, '', '/');
  });
  it('a cashier is told to ask a manager and gets no action', async () => {
    perms = new Set(['catalog:read']); setup(); await userEvent.setup().click(screen.getByText('miss'));
    expect(toasts().getByRole('alert')).toHaveTextContent(/ask a manager to link it/i);
    expect(screen.queryByRole('button', { name: 'Link…' })).toBeNull();
  });
  it('offline: no link action even for a manager', async () => {
    perms = new Set(['catalog:write']); useConnectivity.setState({ browserOnline: false, serviceReachable: true }); setup();
    await userEvent.setup().click(screen.getByText('miss')); expect(screen.queryByRole('button', { name: 'Link…' })).toBeNull();
  });
});

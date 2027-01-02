import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ToastProvider } from '@storefront/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoApi, demoControls } from '../../api/demo/service';
import { useCart } from '../../state/cart';

const session = vi.hoisted(() => ({ mode: 'demo', signOut: vi.fn(async (_o?: unknown) => ({ blocked: 0 })), refresh: vi.fn(async () => {}) }));
vi.mock('../../state/session', () => ({ useSession: () => session }));

import { DemoBanner } from './AppShell';
import { DemoGuide } from './DemoGuide';

const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><ToastProvider>
    <MemoryRouter initialEntries={['/pos']}><Routes><Route path="/pos" element={ui} /><Route path="/demo" element={<div>PICKER PAGE</div>} /></Routes></MemoryRouter>
  </ToastProvider></QueryClientProvider>,
);

beforeEach(async () => { sessionStorage.clear(); session.signOut.mockClear(); useCart.getState().clear(); await demoControls.loadProfile('classic'); });
afterEach(cleanup);

describe('DemoGuide', () => {
  it('lists the active shop checklist in a dialog and returns focus to the trigger on Escape', async () => {
    await demoControls.loadProfile('toys');
    const user = userEvent.setup();
    wrap(<DemoGuide />);
    const trigger = screen.getByRole('button', { name: 'Try this' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Birthday party kit');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });
  it('resets the active shop, clears the cart and says so', async () => {
    const store = (await demoApi.me()).stores[0]!;
    const variantId = demoControls.firstSingleUnitVariant()!;
    const seeded = (await demoApi.listInventory(store.id)).find((i) => i.variantId === variantId)!.onHand;
    demoControls.sellOutside(variantId, 1);
    useCart.getState().add({ variantId, name: 'X', sku: 'X', unitPriceMinor: 100, taxRateBps: 0, trackStock: true });
    const user = userEvent.setup();
    wrap(<DemoGuide />);
    await user.click(screen.getByRole('button', { name: 'Try this' }));
    await user.click(await screen.findByRole('button', { name: 'Reset demo shop' }));
    expect(await screen.findByText('Demo shop reset')).toBeTruthy();
    expect((await demoApi.listInventory(store.id)).find((i) => i.variantId === variantId)!.onHand).toBe(seeded);
    expect(useCart.getState().lines).toHaveLength(0);
    expect(demoControls.profileSlug()).toBe('classic');
  });
  it('switches shop by signing out, then loading the picker fresh so sign-in cannot win the redirect', async () => {
    const assign = vi.fn();
    const real = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...real, assign } });
    try {
      const user = userEvent.setup();
      wrap(<DemoGuide />);
      await user.click(screen.getByRole('button', { name: 'Try this' }));
      await user.click(await screen.findByRole('button', { name: 'Switch demo shop' }));
      expect(session.signOut).toHaveBeenCalledWith({ discardUnsynced: true });
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/demo'));
    } finally { Object.defineProperty(window, 'location', { configurable: true, value: real }); }
  });
});

describe('DemoBanner', () => {
  it('keeps the unmistakable notice and Exit demo next to the guide', () => {
    wrap(<DemoBanner />);
    expect(screen.getByText(/DEMO MODE — sample data only/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Exit demo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try this' })).toBeTruthy();
  });
  it('renders nothing outside demo mode', () => {
    session.mode = 'live';
    try { wrap(<DemoBanner />); expect(screen.queryByRole('region', { name: 'Demo mode notice' })).toBeNull(); } finally { session.mode = 'demo'; }
  });
});

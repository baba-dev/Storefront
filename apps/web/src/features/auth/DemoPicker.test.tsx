import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_META } from '../../api/demo/profiles/meta';

const session = vi.hoisted(() => ({ status: 'anonymous' as string, mode: 'live' as string, enterDemo: vi.fn(async (_slug?: string) => {}) }));
vi.mock('../../state/session', () => ({ useSession: () => session }));

import { DemoPicker, DemoShopRoute } from './DemoPicker';

const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/demo" element={<DemoPicker />} />
      <Route path="/demo/:slug" element={<DemoShopRoute />} />
      <Route path="/pos" element={<div>POS PAGE</div>} />
      <Route path="/online-orders" element={<div>ONLINE ORDERS PAGE</div>} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { session.status = 'anonymous'; session.mode = 'live'; session.enterDemo.mockClear(); });
afterEach(cleanup);

describe('DemoPicker', () => {
  it('lists the five shops as keyboard-reachable links with their highlights and order counts', () => {
    renderAt('/demo');
    const links = within(screen.getByRole('list', { name: 'Demo shops' })).getAllByRole('link').filter((l) => l.getAttribute('href')!.startsWith('/demo/'));
    expect(links.map((l) => l.getAttribute('href'))).toEqual(DEMO_META.map((m) => `/demo/${m.slug}`));
    for (const m of DEMO_META) {
      expect(screen.getByRole('link', { name: m.name })).toBeTruthy();
      expect(screen.getByText(`${m.orders} orders`)).toBeTruthy();
      for (const h of m.highlights) expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText(/Demo Retail Co/)).toBeNull();
  });
  it('gives every shop card a labelled link to its own public demo shop, as a full page load outside the register router', () => {
    renderAt('/demo');
    const links = screen.getAllByRole('link', { name: /^Visit the demo shop/ });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(DEMO_META.map((m) => `/shop/demo/${m.slug}`));
    for (const m of DEMO_META) expect(screen.getByRole('link', { name: `Visit the demo shop for ${m.name}` })).toBeTruthy();
    expect(screen.getByText(/customer side/i)).toBeTruthy();
  });
  it('asks a signed-in merchant to sign out first and never offers the shops', () => {
    session.status = 'ready'; session.mode = 'live';
    renderAt('/demo');
    expect(screen.getByText(/Sign out of your account to try the demo/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: DEMO_META[0]!.name })).toBeNull();
    expect(screen.queryByRole('link', { name: /Visit the demo shop/ })).toBeNull();
  });
  it('sends someone already in a demo straight back to the register', () => {
    session.status = 'ready'; session.mode = 'demo';
    renderAt('/demo');
    expect(screen.getByText('POS PAGE')).toBeTruthy();
  });
});

describe('DemoShopRoute', () => {
  it('opens the shop for a valid slug exactly once, then lands on the register', async () => {
    renderAt('/demo/toys');
    await waitFor(() => expect(screen.getByText('POS PAGE')).toBeTruthy());
    expect(session.enterDemo).toHaveBeenCalledTimes(1);
    expect(session.enterDemo).toHaveBeenCalledWith('toys');
  });
  it('opens a different shop with its own slug', async () => {
    renderAt('/demo/grocers');
    await waitFor(() => expect(screen.getByText('POS PAGE')).toBeTruthy());
    expect(session.enterDemo).toHaveBeenCalledWith('grocers');
  });
  it('lands on a safe internal ?next= page after entering', async () => {
    renderAt('/demo/toys?next=/online-orders');
    await waitFor(() => expect(screen.getByText('ONLINE ORDERS PAGE')).toBeTruthy());
    expect(session.enterDemo).toHaveBeenCalledWith('toys');
  });
  it.each(['//evil.example', 'https://x.example', '/\\evil.example', 'javascript:alert(1)', 'online-orders'])('ignores the unsafe ?next=%s and lands on the register', async (next) => {
    renderAt(`/demo/toys?next=${encodeURIComponent(next)}`);
    await waitFor(() => expect(screen.getByText('POS PAGE')).toBeTruthy());
  });
  it('shows a friendly not-found for an unknown shop', () => {
    renderAt('/demo/nope');
    expect(screen.getByText(/That demo shop doesn't exist/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /See all demo shops/ }).getAttribute('href')).toBe('/demo');
    expect(session.enterDemo).not.toHaveBeenCalled();
  });
  it('refuses to replace a live session', () => {
    session.status = 'ready'; session.mode = 'live';
    renderAt('/demo/toys');
    expect(screen.getByText(/Sign out of your account to try the demo/)).toBeTruthy();
    expect(session.enterDemo).not.toHaveBeenCalled();
  });
  it('shows an error with a way back when the shop fails to open', async () => {
    session.enterDemo.mockRejectedValueOnce(new Error('boom'));
    renderAt('/demo/mall');
    await waitFor(() => expect(screen.getByText(/couldn't open this demo shop/i)).toBeTruthy());
    expect(screen.getByRole('link', { name: /See all demo shops/ })).toBeTruthy();
  });
});

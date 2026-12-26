import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => { session.status = 'anonymous'; session.mode = 'live'; session.enterDemo.mockClear(); });
afterEach(cleanup);

describe('DemoPicker', () => {
  it('lists the five shops as keyboard-reachable links with their highlights and order counts', () => {
    renderAt('/demo');
    const links = screen.getAllByRole('link', { name: /^Open / });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(DEMO_META.map((m) => `/demo/${m.slug}`));
    for (const m of DEMO_META) {
      expect(screen.getByRole('link', { name: `Open ${m.name}` })).toBeTruthy();
      expect(screen.getByText(`${m.orders} orders`)).toBeTruthy();
      for (const h of m.highlights) expect(screen.getAllByText(h).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText(/Demo Retail Co/)).toBeNull();
  });
  it('asks a signed-in merchant to sign out first and never offers the shops', () => {
    session.status = 'ready'; session.mode = 'live';
    renderAt('/demo');
    expect(screen.getByText(/Sign out of your account to try the demo/)).toBeTruthy();
    expect(screen.queryAllByRole('link', { name: /^Open / })).toHaveLength(0);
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

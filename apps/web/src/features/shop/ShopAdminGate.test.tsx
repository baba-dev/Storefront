import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDemoOutlet } from '../../state/demo-outlet';
import { LiveOnly, shopAdminAvailable } from './ShopAdminGate';
import { sessionValue } from './test-support';

let session: Record<string, unknown> = {};
vi.mock('../../state/session', () => ({ useSession: () => session }));

const show = () => render(<MemoryRouter><LiveOnly><p>ORDERS</p></LiveOnly></MemoryRouter>);
beforeEach(() => { session = sessionValue(); setDemoOutlet(null); });
afterEach(() => { cleanup(); setDemoOutlet(null); });

describe('who can see the online orders screens', () => {
  it('is live, or a demo outlet that has a shop', () => {
    expect(shopAdminAvailable('live', null)).toBe(true);
    expect(shopAdminAvailable('demo', 'toys')).toBe(true);
    expect(shopAdminAvailable('demo', null)).toBe(false);
  });
  it('renders the page in a demo outlet with a shop', () => {
    session = sessionValue({ mode: 'demo' }); setDemoOutlet('toys');
    show();
    expect(screen.getByText('ORDERS')).toBeInTheDocument();
  });
  it('explains that the classic demo has no shop', () => {
    session = sessionValue({ mode: 'demo' }); setDemoOutlet('classic');
    show();
    expect(screen.queryByText('ORDERS')).toBeNull();
    expect(screen.getByText('Not available in the demo yet')).toBeInTheDocument();
  });
  it('renders the page in live mode', () => {
    show();
    expect(screen.getByText('ORDERS')).toBeInTheDocument();
  });
});

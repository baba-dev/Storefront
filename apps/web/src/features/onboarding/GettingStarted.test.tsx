import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { GettingStarted, type GettingStartedItem } from './GettingStarted';

const items: GettingStartedItem[] = [
  { id: 'verify', done: true, label: 'Verify your email', to: '/settings?tab=prefs' },
  { id: 'products', done: false, label: 'Add your products', to: '/products' },
  { id: 'receipts', done: false, label: 'Polish your receipts', to: '/settings?tab=receipt' },
];
const view = (list = items, orgId = 'o1') => render(<MemoryRouter><GettingStarted items={list} orgId={orgId} /></MemoryRouter>);

describe('GettingStarted', () => {
  it('lists only not-done items as links to their destination', () => {
    view();
    expect(screen.getByRole('link', { name: /Add your products/ })).toHaveAttribute('href', '/products');
    expect(screen.getByRole('link', { name: /Polish your receipts/ })).toHaveAttribute('href', '/settings?tab=receipt');
    expect(screen.queryByText('Verify your email')).not.toBeInTheDocument();
  });
  it('dismisses, and stays dismissed after a re-render', async () => {
    const user = userEvent.setup(); const { unmount } = view();
    await user.click(screen.getByRole('button', { name: 'Dismiss getting started' }));
    expect(screen.queryByText(/Add your products/)).not.toBeInTheDocument();
    unmount(); view();
    expect(screen.queryByText(/Add your products/)).not.toBeInTheDocument();
    expect(localStorage.getItem('storefront-getting-started-dismissed:o1')).toBe('1');
  });
  it('keeps dismissal per organization', async () => {
    const user = userEvent.setup(); const { unmount } = view();
    await user.click(screen.getByRole('button', { name: 'Dismiss getting started' })); unmount();
    view(items, 'o2');
    expect(screen.getByText(/Add your products/)).toBeInTheDocument();
  });
  it('renders nothing when everything is done', () => {
    const { container } = view(items.map((i) => ({ ...i, done: true })));
    expect(container).toBeEmptyDOMElement();
  });
});

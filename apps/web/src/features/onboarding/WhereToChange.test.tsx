import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { WhereToChange } from './WhereToChange';

const view = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('WhereToChange', () => {
  it('links a settings tab to its deep link', () => {
    view(<WhereToChange items={[{ tab: 'tax', label: 'Settings → Tax & rounding' }]} />);
    expect(screen.getByRole('link', { name: 'Settings → Tax & rounding' })).toHaveAttribute('href', '/settings?tab=tax');
  });
  it('links a plain route as given', () => {
    view(<WhereToChange items={[{ to: '/products', label: 'Products' }]} />);
    expect(screen.getByRole('link', { name: 'Products' })).toHaveAttribute('href', '/products');
  });
  it('shows the lead-in, every link and the optional note', () => {
    view(<WhereToChange items={[{ tab: 'business', label: 'Settings → Business' }, { tab: 'stores', label: 'Settings → Stores & registers' }]} note="Currency is fixed after registration." />);
    const box = screen.getByTestId('where-to-change');
    expect(within(box).getByText(/Change this later in/)).toBeInTheDocument();
    expect(within(box).getAllByRole('link')).toHaveLength(2);
    expect(within(box).getByText('Currency is fixed after registration.')).toBeInTheDocument();
  });
});

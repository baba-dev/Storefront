import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { SwipeRow } from './ProductRow';

const items = (n: number) => Array.from({ length: n }, (_, i) => <li key={i}>Item {i}</li>);
/** jsdom has no layout, so give the row a size and a scroll position by hand. */
function measure(row: HTMLElement, left: number) {
  Object.defineProperties(row, { clientWidth: { value: 400, configurable: true }, scrollWidth: { value: 1000, configurable: true }, scrollLeft: { value: left, configurable: true } });
  fireEvent.scroll(row);
}
const show = () => render(<MemoryRouter><SwipeRow title="Featured" seeAllHref="/products?featured=1">{items(5)}</SwipeRow></MemoryRouter>);

describe('SwipeRow', () => {
  it('names itself, links to the full list and offers no arrows when everything fits', () => {
    show();
    expect(screen.getByRole('region', { name: 'Featured' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all featured' })).toHaveAttribute('href', '/products?featured=1');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('moves a screenful at a time, and each arrow stops at its end without losing focus', async () => {
    show();
    const row = screen.getByRole('list', { name: 'Featured' });
    const scrollBy = vi.fn(); row.scrollBy = scrollBy;
    measure(row, 0);
    const previous = screen.getByRole('button', { name: 'Previous featured' }), next = screen.getByRole('button', { name: 'Next featured' });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(previous);
    expect(scrollBy).not.toHaveBeenCalled();
    await userEvent.click(next);
    expect(scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 400 }));
    measure(row, 600);
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).toHaveFocus();
    expect(previous).not.toHaveAttribute('aria-disabled');
  });
});

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShopApp } from './ShopApp';
import { useCart } from './cart';

const config = { name: 'Fundoo Toys', currency: 'INR', deliveryFeeMinor: 4000, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, contactText: 'Call 98765', policyText: 'No returns on opened puzzles.' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const V1 = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';

beforeEach(() => { useCart.setState({ lines: [] }); window.scrollTo = vi.fn(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

function open(path: string, res: Response | Promise<Response>) {
  window.history.pushState({}, '', path);
  const fn = vi.fn(async () => res);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('ShopApp shell', () => {
  it('shows a loading state, then the header, skip link, main and footer text', async () => {
    open('/shop', json(200, { data: config }));
    render(<ShopApp />);
    expect(screen.getByRole('status')).toHaveTextContent('Opening the shop');
    expect(await screen.findByRole('link', { name: /Fundoo Toys/ })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#shop-main');
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('search')).toBeInTheDocument();
    // The home page repeats contact and policy text in the hero and strip, so assert the footer's copy specifically.
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByText('Call 98765')).toBeInTheDocument();
    expect(footer.getByText('No returns on opened puzzles.')).toBeInTheDocument();
    expect(document.title).toContain('Fundoo Toys');
  });

  it('shows a clear closed state on 404 SHOP_DISABLED', async () => {
    open('/shop', json(404, { error: { code: 'SHOP_DISABLED', message: 'The online shop is not open.' } }));
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { name: 'The shop is not open right now' })).toBeVisible();
    expect(screen.queryByRole('search')).toBeNull();
  });

  it('sets a neutral title and a shop description while loading, then the shop name', async () => {
    document.title = 'Storefront — Retail, beautifully run';
    open('/shop', json(200, { data: config }));
    render(<ShopApp />);
    expect(document.title).toBe('Opening the shop · Online shop');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).not.toMatch(/point of sale/i);
    await screen.findByRole('link', { name: /Fundoo Toys/ });
    await waitFor(() => expect(document.title).toContain('Fundoo Toys'));
  });

  it('titles the closed state', async () => {
    open('/shop', json(404, { error: { code: 'SHOP_DISABLED', message: 'x' } }));
    render(<ShopApp />);
    await screen.findByRole('heading', { name: 'The shop is not open right now' });
    expect(document.title).toBe('The shop is not open right now · Online shop');
  });

  it('titles the error state', async () => {
    window.history.pushState({}, '', '/shop');
    vi.stubGlobal('fetch', vi.fn(async () => json(500, { error: { code: 'BOOM', message: 'x' } })));
    // The query retries twice with a 1 s then 2 s back-off; the clock is faked so the test does not wait for it.
    vi.useFakeTimers();
    render(<ShopApp />);
    await act(() => vi.advanceTimersByTimeAsync(3500));
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(document.title).toBe('We could not open the shop · Online shop');
  });

  it('offers a retry when the shop cannot be reached', async () => {
    window.history.pushState({}, '', '/shop');
    const fn = vi.fn()
      .mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValue(json(200, { data: config }));
    vi.stubGlobal('fetch', fn);
    vi.useFakeTimers();
    render(<ShopApp />);
    await act(() => vi.advanceTimersByTimeAsync(3500));
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.getByRole('link', { name: /Fundoo Toys/ })).toBeVisible();
  });

  it('submitting search navigates to /products?q=', async () => {
    open('/shop', json(200, { data: config }));
    render(<ShopApp />);
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search products' }), 'red train{Enter}');
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe('/shop/products?q=red%20train'));
    expect(screen.getByRole('searchbox', { name: 'Search products' })).toHaveValue('red train');
  });

  it('cart link announces the count in a live region', async () => {
    open('/shop', json(200, { data: config }));
    render(<ShopApp />);
    expect(await screen.findByRole('link', { name: 'Cart, 0 items in cart' })).toBeVisible();
    useCart.getState().add(V1, 2);
    expect(await screen.findByRole('link', { name: 'Cart, 2 items in cart' })).toBeVisible();
    expect(screen.getAllByRole('status').some((n) => n.textContent === '2 items in cart')).toBe(true);
  });

  it('routes /cart and unknown paths', async () => {
    open('/shop/cart', json(200, { data: config }));
    const { unmount } = render(<ShopApp />);
    expect(await screen.findByRole('heading', { name: 'Your cart' })).toBeVisible();
    unmount();
    open('/shop/nope', json(200, { data: config }));
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { name: 'We could not find that page' })).toBeVisible();
  });

  it('theme toggle switches the document theme', async () => {
    open('/shop', json(200, { data: config }));
    document.documentElement.dataset.theme = 'light';
    render(<ShopApp />);
    await userEvent.click(await screen.findByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopProduct } from '@storefront/contracts';
import { ShopApp } from '../ShopApp';
import { useCart } from '../cart';

const config = { name: 'Fundoo Toys', currency: 'INR', deliveryFeeMinor: 4000, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, contactText: 'Call 98765', policyText: 'No returns on opened puzzles.' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CAT_A = uuid(901); const CAT_B = uuid(902);
const categories = [{ id: CAT_A, name: 'Trains' }, { id: CAT_B, name: 'Puzzles' }];
const mk = (n: number, over: Partial<ShopProduct> = {}): ShopProduct => ({
  id: uuid(n), name: `Toy ${n}`, description: `About toy ${n}\nSecond line <b>not html</b>`, categoryId: CAT_A, imageUrl: null, currency: 'INR', fromPriceMinor: 10000 + n, featured: false,
  variants: [{ id: uuid(1000 + n), name: 'Default', priceMinor: 10000 + n, taxMode: 'inclusive', taxRateBps: 0, stock: 'in_stock', sellable: true }], ...over,
});

type Handler = (url: URL) => Response | undefined;
function serve(extra: Handler = () => undefined, products: ShopProduct[] = [mk(1), mk(2)]) {
  const fn = vi.fn(async (input: string) => {
    const url = new URL(input, 'http://localhost');
    const custom = extra(url);
    if (custom) return custom;
    if (url.pathname === '/api/v1/shop/config') return json(200, { data: config });
    if (url.pathname === '/api/v1/shop/categories') return json(200, { data: categories });
    if (url.pathname === '/api/v1/shop/products') return json(200, { data: products, page: { cursor: null } });
    const one = /^\/api\/v1\/shop\/products\/(.+)$/.exec(url.pathname);
    if (one) { const p = products.find((x) => x.id === one[1]); return p ? json(200, { data: p }) : json(404, { error: { code: 'NOT_FOUND', message: 'Product not found.' } }); }
    return json(404, {});
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
const productCalls = (fn: ReturnType<typeof serve>) => fn.mock.calls.map((c) => new URL(c[0], 'http://localhost')).filter((u) => u.pathname === '/api/v1/shop/products');
const go = (path: string) => window.history.pushState({}, '', path);

beforeEach(() => { useCart.setState({ lines: [] }); window.scrollTo = vi.fn(); });
afterEach(() => vi.unstubAllGlobals());

describe('ProductsPage', () => {
  it('passes q, category and sort from the URL to the API and marks the active category', async () => {
    const fn = serve();
    go(`/shop/products?q=train&category=${CAT_A}&sort=price_asc`);
    render(<ShopApp />);
    await screen.findByRole('link', { name: 'Toy 1' });
    const call = productCalls(fn)[0]!;
    expect(call.searchParams.get('q')).toBe('train');
    expect(call.searchParams.get('category')).toBe(CAT_A);
    expect(call.searchParams.get('sort')).toBe('price_asc');
    expect(screen.getByRole('link', { name: 'Trains' })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('link', { name: 'All' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toHaveValue('price_asc');
  });

  it('ignores an unknown sort value', async () => {
    const fn = serve();
    go('/shop/products?sort=bogus');
    render(<ShopApp />);
    await screen.findByRole('link', { name: 'Toy 1' });
    expect(productCalls(fn)[0]!.searchParams.has('sort')).toBe(false);
  });

  it('choosing a sort updates the URL and refetches', async () => {
    const fn = serve();
    go('/shop/products');
    render(<ShopApp />);
    await screen.findByRole('link', { name: 'Toy 1' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'price_desc');
    await waitFor(() => expect(window.location.search).toBe('?sort=price_desc'));
    await waitFor(() => expect(productCalls(fn).some((u) => u.searchParams.get('sort') === 'price_desc')).toBe(true));
  });

  it('"Load more" fetches the next page with the cursor and appends', async () => {
    const fn = serve((url) => {
      if (url.pathname !== '/api/v1/shop/products') return undefined;
      return url.searchParams.get('cursor') === '2'
        ? json(200, { data: [mk(3)], page: { cursor: null } })
        : json(200, { data: [mk(1), mk(2)], page: { cursor: '2' } });
    });
    go('/shop/products');
    render(<ShopApp />);
    await screen.findByRole('link', { name: 'Toy 2' });
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: 'Toy 3' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Toy 1' })).toBeVisible();
    expect(productCalls(fn)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('shows a neutral empty state with a way to clear filters', async () => {
    serve((url) => (url.pathname === '/api/v1/shop/products' ? json(200, { data: [], page: { cursor: null } }) : undefined));
    go('/shop/products?q=zzz');
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { name: /No products match/ })).toBeVisible();
    expect(document.body.textContent).not.toMatch(/No toys/);
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/shop/products');
  });

  it('shows an error with retry', async () => {
    let fail = true;
    serve((url) => (url.pathname === '/api/v1/shop/products' && fail ? json(400, { error: { code: 'BAD', message: 'x' } }) : undefined));
    go('/shop/products');
    render(<ShopApp />);
    const alert = await screen.findByRole('alert');
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Toy 1' })).toBeVisible();
  });
});

describe('ProductPage', () => {
  const two = mk(7, {
    variants: [
      { id: uuid(71), name: 'Small', priceMinor: 10000, taxMode: 'exclusive', taxRateBps: 1800, stock: 'in_stock', sellable: true },
      { id: uuid(72), name: 'Large', priceMinor: 20000, taxMode: 'exclusive', taxRateBps: 1800, stock: 'low', sellable: true },
    ], fromPriceMinor: 10000, featured: false,
  });

  it('lets the shopper pick a variant, updates price and adds the chosen variant x quantity', async () => {
    serve(undefined, [two]);
    go(`/shop/p/${two.id}`);
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Toy 7' })).toBeVisible();
    const group = screen.getByRole('radiogroup', { name: /option/i });
    expect(within(group).getByRole('radio', { name: /Small/ })).toBeChecked();
    await userEvent.click(within(group).getByRole('radio', { name: /Large/ }));
    expect(screen.getByText('Only a few left')).toBeInTheDocument();
    expect(screen.getByTestId('price')).toHaveTextContent('₹200.00');
    expect(screen.getByTestId('price')).toHaveTextContent('+ tax');
    await userEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    await userEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    expect(useCart.getState().lines).toEqual([{ variantId: uuid(72), quantity: 3, productId: uuid(7) }]);
  });

  it('caps the quantity stepper at 20 and floors it at 1', async () => {
    serve(undefined, [mk(8)]);
    go(`/shop/p/${uuid(8)}`);
    render(<ShopApp />);
    await screen.findByRole('heading', { level: 1, name: 'Toy 8' });
    const dec = screen.getByRole('button', { name: 'Decrease quantity' });
    expect(dec).toHaveAttribute('aria-disabled', 'true');
    for (let i = 0; i < 25; i += 1) await userEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
    expect(screen.getByTestId('qty')).toHaveTextContent('20');
    expect(screen.getByRole('button', { name: 'Increase quantity' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('renders the description as plain text, never HTML', async () => {
    serve(undefined, [mk(9)]);
    go(`/shop/p/${uuid(9)}`);
    const { container } = render(<ShopApp />);
    await screen.findByRole('heading', { level: 1, name: 'Toy 9' });
    expect(container.querySelector('.shop-prose b')).toBeNull();
    expect(container.textContent).toContain('<b>not html</b>');
  });

  it('links the breadcrumb back to the category', async () => {
    serve(undefined, [mk(10)]);
    go(`/shop/p/${uuid(10)}`);
    render(<ShopApp />);
    await screen.findByRole('heading', { level: 1, name: 'Toy 10' });
    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(await within(nav).findByRole('link', { name: 'Trains' })).toHaveAttribute('href', `/shop/products?category=${CAT_A}`);
  });

  it('shows a not-found state for an unknown or hidden product', async () => {
    serve(undefined, []);
    go(`/shop/p/${uuid(404)}`);
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { name: 'We could not find that product' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Browse the shop' })).toBeVisible();
    expect(document.title).toContain('Product not found');
  });

  it('shows "Available in store" and no add button for a non-sellable variant', async () => {
    serve(undefined, [mk(11, { variants: [{ id: uuid(111), name: 'Default', priceMinor: 500, taxMode: 'inclusive', taxRateBps: 0, stock: 'in_stock', sellable: false }] })]);
    go(`/shop/p/${uuid(11)}`);
    render(<ShopApp />);
    await screen.findByRole('heading', { level: 1, name: 'Toy 11' });
    expect(screen.getByText('Available in store')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull();
  });
});

describe('HomePage', () => {
  it('shows the shop name, contact text, category tiles and new arrivals (sort=new, 8)', async () => {
    const fn = serve();
    go('/shop');
    render(<ShopApp />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Fundoo Toys' })).toBeVisible();
    const hero = screen.getByRole('heading', { level: 1 }).closest('section')!;
    expect(hero).toHaveTextContent('Call 98765');
    expect(await screen.findByRole('link', { name: /Puzzles/ })).toHaveAttribute('href', `/shop/products?category=${CAT_B}`);
    expect(await screen.findByRole('link', { name: 'Toy 1' })).toBeVisible();
    const call = productCalls(fn)[0]!;
    expect(call.searchParams.get('sort')).toBe('new');
    expect(call.searchParams.get('limit')).toBe('8');
    expect(screen.getByRole('region', { name: 'Good to know' })).toHaveTextContent('No returns on opened puzzles.');
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShopApp } from './ShopApp';
import { DemoNotFound } from './DemoNotFound';
import { createDemoShop } from './demo-adapter';
import { loadDemoCatalogue, type DemoCatalogue } from './demo-catalogues';
import { clearDemoShopOrders, getDemoShopOrder, listDemoShopOrders, saveDemoShopOrder, type DemoShopSlug } from '../lib/demo-shop-orders';
import { useCart } from './cart';

const BANNER = 'DEMO SHOP: orders are not real';
let fetchSpy: ReturnType<typeof vi.fn>;
let toys: DemoCatalogue;
const first = (name: string) => toys.products.find((p) => p.name === name)!;

beforeEach(async () => {
  toys = await loadDemoCatalogue('toys');
  sessionStorage.clear(); localStorage.clear(); clearDemoShopOrders(); window.scrollTo = vi.fn();
  fetchSpy = vi.fn(async () => { throw new Error('the demo shop must not use the network'); });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function openDemo(path: string, slug: DemoShopSlug = 'toys') {
  window.history.pushState({}, '', path);
  const catalogue = await loadDemoCatalogue(slug);
  return render(<ShopApp demo={{ slug, outletName: catalogue.name, api: createDemoShop(slug, catalogue).api }} />);
}
const bannerOf = () => screen.getByRole('region', { name: 'Demo shop notice' });

describe('demo shop banner', () => {
  it.each([
    ['home', '/shop/demo/toys'],
    ['products', '/shop/demo/toys/products'],
    ['product', () => `/shop/demo/toys/p/${first('Plush dino').id}`],
    ['cart', '/shop/demo/toys/cart'],
    ['checkout', '/shop/demo/toys/checkout'],
    ['order', '/shop/demo/toys/order/DEMO-NOPE#abc'],
    ['unknown route', '/shop/demo/toys/nowhere'],
  ])('shows the non-dismissible banner on the %s page', async (_n, path) => {
    await openDemo(typeof path === 'function' ? path() : path);
    await screen.findByRole('region', { name: 'Demo shop notice' });
    const banner = bannerOf();
    expect(within(banner).getByText(BANNER)).toBeVisible();
    expect(within(banner).getByRole('link', { name: 'Open the register demo' })).toHaveAttribute('href', '/demo/toys');
    expect(within(banner).getByRole('link', { name: 'All demos' })).toHaveAttribute('href', '/demo');
    expect(within(banner).queryByRole('button')).toBeNull();
    expect(document.title.startsWith('[DEMO]')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the banner while the demo shop is loading', async () => {
    window.history.pushState({}, '', '/shop/demo/toys');
    const catalogue = await loadDemoCatalogue('toys');
    const { api } = createDemoShop('toys', catalogue);
    render(<ShopApp demo={{ slug: 'toys', outletName: catalogue.name, api: { ...api, config: () => new Promise(() => {}) } }} />);
    expect(await screen.findByRole('region', { name: 'Demo shop notice' })).toBeVisible();
    expect(screen.getByText(/Opening the shop/)).toBeVisible();
  });

  it('shows the banner when the demo shop cannot open', async () => {
    window.history.pushState({}, '', '/shop/demo/toys');
    const catalogue = await loadDemoCatalogue('toys');
    const { api } = createDemoShop('toys', catalogue);
    render(<ShopApp demo={{ slug: 'toys', outletName: catalogue.name, api: { ...api, config: async () => { throw new Error('boom'); } } }} />);
    expect(await screen.findByText('We could not open the shop', {}, { timeout: 8000 })).toBeVisible();
    expect(bannerOf()).toBeVisible();
  }, 15_000);

  it('is absent from the live shop, which uses the real api', async () => {
    window.history.pushState({}, '', '/shop/products');
    const live = vi.fn(async () => new Response(JSON.stringify({ data: { name: 'Corner Shop', currency: 'INR', deliveryFeeMinor: 0, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, contactText: '', policyText: '' }, page: { cursor: null } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', live);
    render(<ShopApp />);
    await screen.findByRole('link', { name: /Corner Shop/ });
    expect(screen.queryByRole('region', { name: 'Demo shop notice' })).toBeNull();
    expect(screen.queryByText(BANNER)).toBeNull();
    expect(document.title.startsWith('[DEMO]')).toBe(false);
    expect((live.mock.calls as unknown as [string][])[0]![0]).toBe('/api/v1/shop/config');
  });

  it('ignores a demo adapter handed to a live /shop path', async () => {
    window.history.pushState({}, '', '/shop');
    const live = vi.fn(async () => new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', live);
    const catalogue = await loadDemoCatalogue('toys');
    render(<ShopApp demo={{ slug: 'toys', outletName: catalogue.name, api: createDemoShop('toys', catalogue).api }} />);
    await waitFor(() => expect(live).toHaveBeenCalled());
    expect((live.mock.calls as unknown as [string][])[0]![0]).toBe('/api/v1/shop/config');
    expect(screen.queryByRole('region', { name: 'Demo shop notice' })).toBeNull();
  });
});

describe('demo shop flow, no network', () => {
  it('browses, adds to cart and places a demo order that the merchant demo can pick up, with zero fetch calls', async () => {
    const user = userEvent.setup();
    await openDemo('/shop/demo/toys/products');
    const plush = first('Plush dino');
    await user.click(await screen.findByRole('link', { name: plush.name }));
    await user.click(await screen.findByRole('button', { name: /Add to cart/ }));
    expect(useCart.getState().lines.map((l) => l.variantId)).toEqual([plush.variants[0]!.id]);
    expect(localStorage.getItem('shop-cart-v1')).toBeNull(); // the demo cart never touches the live cart

    await user.click(screen.getByRole('link', { name: /Cart/ }));
    await user.click(await screen.findByRole('link', { name: 'Checkout' }));
    expect(await screen.findByRole('heading', { name: 'Checkout' })).toBeVisible();
    expect(screen.getByText(/DEMO ORDER/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Place demo order' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Place order$/ })).toBeNull();
    expect(screen.getByText(/Use made-up details/)).toBeVisible();

    await user.type(screen.getByLabelText('Full name'), 'Demo Shopper');
    await user.type(screen.getByLabelText('Phone number'), '9876543210');
    await user.type(screen.getByLabelText('Address line 1'), '1 Test Lane');
    await user.type(screen.getByLabelText('City or town'), 'Mumbai');
    await user.type(screen.getByLabelText('Pincode'), '400001');
    await user.click(screen.getByLabelText(/Cash on delivery/));
    await user.click(screen.getByRole('button', { name: 'Place demo order' }));

    expect(await screen.findByText(/Nothing was ordered/)).toBeVisible();
    expect(window.location.pathname).toMatch(/^\/shop\/demo\/toys\/order\/DEMO-/);
    expect(screen.getByRole('heading', { name: 'Demo order received' })).toBeVisible();
    expect(screen.queryByText(/Open my UPI app/)).toBeNull();
    expect(screen.queryByText(/Pay by UPI/)).toBeNull();
    expect(bannerOf()).toBeVisible();

    // The merchant demo, not a button here, confirms the order: the shop only links to it.
    expect(screen.queryByRole('button', { name: /Simulate shop confirming payment/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'See this order as the shop owner' })).toHaveAttribute('href', '/demo/toys?next=/online-orders');
    const [stored] = listDemoShopOrders('toys');
    expect(stored).toMatchObject({ status: 'new', paymentState: 'awaiting', customerName: 'Demo Shopper', paymentPreference: 'cod' });

    // When the merchant demo confirms it (here: a write to the shared store), the open order page follows along.
    saveDemoShopOrder({ ...getDemoShopOrder('toys', stored!.code)!, status: 'confirmed', paymentState: 'confirmed', updatedAt: Date.now() });
    expect(await screen.findByRole('heading', { name: 'Demo order confirmed' })).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('opens each outlet as its own shop with its own name and products', async () => {
    const grocers = await loadDemoCatalogue('grocers');
    await openDemo('/shop/demo/grocers', 'grocers');
    expect(await screen.findByRole('link', { name: new RegExp(grocers.name.replace(/[()]/g, '\\$&')) })).toBeVisible();
    expect(bannerOf()).toBeVisible();
    expect(within(bannerOf()).getByRole('link', { name: 'Open the register demo' })).toHaveAttribute('href', '/demo/grocers');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the demo not-found page, with the banner and no network, for an unknown outlet', async () => {
    render(<DemoNotFound />);
    expect(within(bannerOf()).getByText(BANNER)).toBeVisible();
    expect(screen.getByRole('heading', { name: /demo shop doesn.t exist/i })).toBeVisible();
    expect(within(bannerOf()).getByRole('link', { name: 'Back to the demo picker' })).toHaveAttribute('href', '/demo');
    expect(screen.getByRole('link', { name: 'See all demos' })).toHaveAttribute('href', '/demo');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the not-found state for an unknown demo order code', async () => {
    await openDemo('/shop/demo/toys/order/DEMO-UNKNOWN#tok');
    expect(await screen.findByRole('heading', { name: /couldn.t find this order/ })).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('explains a forgotten demo order instead of showing the live not-found copy', async () => {
    await openDemo('/shop/demo/toys/order/DEMO-UNKNOWN#tok');
    await screen.findByRole('heading', { name: /couldn.t find this order/ });
    expect(screen.getByText('Demo orders are kept in this browser for 24 hours, and a demo reset forgets them sooner, so this order is no longer here. Start a new demo order from the shop.')).toBeVisible();
    expect(screen.queryByText(/secret part/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to the demo shop' })).toHaveAttribute('href', '/shop/demo/toys/products');
  });

  it('does not advertise payment methods the demo does not run on the home page', async () => {
    await openDemo('/shop/demo/toys');
    await screen.findByRole('heading', { name: 'Good to know' });
    expect(screen.queryByText('Pay by UPI')).toBeNull();
    expect(screen.queryByText('Cash on delivery')).toBeNull();
    expect(screen.getByText('Pick up in store')).toBeVisible();
  });
});

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShopApp } from './ShopApp';
import { createDemoShop } from './demo-adapter';
import { DEMO_PRODUCTS } from './demo-catalogue';
import { useCart } from './cart';

const BANNER = 'DEMO SHOP: orders are not real';
let fetchSpy: ReturnType<typeof vi.fn>;
const first = (name: string) => DEMO_PRODUCTS.find((p) => p.name === name)!;

beforeEach(() => {
  sessionStorage.clear(); localStorage.clear(); window.scrollTo = vi.fn();
  fetchSpy = vi.fn(async () => { throw new Error('the demo shop must not use the network'); });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => { vi.unstubAllGlobals(); });

function openDemo(path: string) {
  window.history.pushState({}, '', path);
  return render(<ShopApp demoShop={createDemoShop()} />);
}
const bannerOf = () => screen.getByRole('region', { name: 'Demo shop notice' });

describe('demo shop banner', () => {
  it.each([
    ['home', '/shop/demo'],
    ['products', '/shop/demo/products'],
    ['product', `/shop/demo/p/${first('Plush dino').id}`],
    ['cart', '/shop/demo/cart'],
    ['checkout', '/shop/demo/checkout'],
    ['order', '/shop/demo/order/DEMO-NOPE#abc'],
    ['unknown route', '/shop/demo/nowhere'],
  ])('shows the non-dismissible banner on the %s page', async (_n, path) => {
    openDemo(path);
    await screen.findByRole('region', { name: 'Demo shop notice' });
    const banner = bannerOf();
    expect(within(banner).getByText(BANNER)).toBeVisible();
    expect(within(banner).getByRole('link', { name: 'Back to the demo picker' })).toHaveAttribute('href', '/demo');
    expect(within(banner).queryByRole('button')).toBeNull();
    expect(document.title.startsWith('[DEMO]')).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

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
    render(<ShopApp demoShop={createDemoShop()} />);
    await waitFor(() => expect(live).toHaveBeenCalled());
    expect((live.mock.calls as unknown as [string][])[0]![0]).toBe('/api/v1/shop/config');
    expect(screen.queryByRole('region', { name: 'Demo shop notice' })).toBeNull();
  });
});

describe('demo shop flow, no network', () => {
  it('browses, adds to cart, places a demo order and simulates the shop confirming, with zero fetch calls', async () => {
    const user = userEvent.setup();
    openDemo('/shop/demo/products');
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

    await user.type(screen.getByLabelText('Full name'), 'Demo Shopper');
    await user.type(screen.getByLabelText('Phone number'), '9876543210');
    await user.type(screen.getByLabelText('Address line 1'), '1 Test Lane');
    await user.type(screen.getByLabelText('City or town'), 'Mumbai');
    await user.type(screen.getByLabelText('Pincode'), '400001');
    await user.click(screen.getByLabelText(/Cash on delivery/));
    await user.click(screen.getByRole('button', { name: 'Place demo order' }));

    expect(await screen.findByText(/Nothing was ordered/)).toBeVisible();
    expect(window.location.pathname).toMatch(/^\/shop\/demo\/order\/DEMO-/);
    expect(screen.getByRole('heading', { name: 'Demo order received' })).toBeVisible();
    expect(screen.queryByText(/Open my UPI app/)).toBeNull();
    expect(screen.queryByText(/Pay by UPI/)).toBeNull();
    expect(bannerOf()).toBeVisible();

    await user.click(screen.getByRole('button', { name: /Simulate shop confirming payment/ }));
    expect(await screen.findByRole('heading', { name: 'Demo order confirmed (simulated)' })).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows the not-found state for an unknown demo order code', async () => {
    openDemo('/shop/demo/order/DEMO-UNKNOWN#tok');
    expect(await screen.findByRole('heading', { name: /couldn.t find this order/ })).toBeVisible();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('explains a reloaded demo order instead of showing the live not-found copy', async () => {
    openDemo('/shop/demo/order/DEMO-UNKNOWN#tok');
    await screen.findByRole('heading', { name: /couldn.t find this order/ });
    expect(screen.getByText('Demo orders are kept only until you reload or leave this page, so this order is gone. Start a new demo order from the shop.')).toBeVisible();
    expect(screen.queryByText(/secret part/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to the demo shop' })).toHaveAttribute('href', '/shop/demo/products');
  });

  it('does not advertise payment methods the demo does not run on the home page', async () => {
    openDemo('/shop/demo');
    await screen.findByRole('heading', { name: 'Good to know' });
    expect(screen.queryByText('Pay by UPI')).toBeNull();
    expect(screen.queryByText('Cash on delivery')).toBeNull();
    expect(screen.getByText('Pick up in store')).toBeVisible();
  });
});

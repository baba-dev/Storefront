import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShopOrderRequest } from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import { shopApi } from './shop-api';

const ID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
type FetchArgs = [path: string, init: RequestInit & { headers: Record<string, string> }];
const mockFetch = (res: Response) => {
  const fn = vi.fn(async (..._args: FetchArgs) => res.clone());
  vi.stubGlobal('fetch', fn);
  return fn;
};
const init = (fn: ReturnType<typeof mockFetch>) => fn.mock.calls[0]![1];
const config = { name: 'Toys', currency: 'INR', deliveryFeeMinor: 4000, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, heroTitle: '', heroTagline: '', contactText: 'Hi', policyText: '' };
const product = { id: ID, name: 'Train', description: null, categoryId: null, imageUrl: null, currency: 'INR', fromPriceMinor: 2500, featured: false,
  variants: [{ id: ID, name: 'Red', priceMinor: 2500, taxMode: 'exclusive', taxRateBps: 0, stock: 'in_stock', sellable: true }] };

afterEach(() => vi.unstubAllGlobals());

describe('shopApi', () => {
  it('config() is a credential-free GET and returns the typed data', async () => {
    const fn = mockFetch(json(200, { data: config }));
    await expect(shopApi.config()).resolves.toEqual(config);
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/config');
    expect(init(fn).credentials).toBe('omit');
    expect(Object.keys(init(fn).headers).map((h) => h.toLowerCase())).not.toContain('x-csrf-token');
  });

  it('maps SHOP_DISABLED to a StorefrontApiError with the server code and status', async () => {
    mockFetch(json(404, { error: { code: 'SHOP_DISABLED', message: 'The online shop is not open.' } }));
    const error = await shopApi.config().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorefrontApiError);
    expect(error).toMatchObject({ code: 'SHOP_DISABLED', status: 404 });
  });

  it('reports an unreachable network as NETWORK_UNAVAILABLE', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    await expect(shopApi.categories()).rejects.toMatchObject({ code: 'NETWORK_UNAVAILABLE', status: 0 });
  });

  it('products() encodes query params and returns the next cursor', async () => {
    const fn = mockFetch(json(200, { data: [product], page: { cursor: '24' } }));
    const result = await shopApi.products({ q: 'red train', category: ID, limit: 24, cursor: '12' });
    expect(fn.mock.calls[0]![0]).toBe(`/api/v1/shop/products?q=red+train&category=${ID}&limit=24&cursor=12`);
    expect(result).toEqual({ products: [product], cursor: '24' });
  });

  it('products() with no params has no query string', async () => {
    const fn = mockFetch(json(200, { data: [], page: { cursor: null } }));
    await shopApi.products();
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/products');
  });

  it('product(id) encodes the id', async () => {
    const fn = mockFetch(json(200, { data: product }));
    await shopApi.product(ID);
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/products/' + ID);
  });

  it('rejects a response that does not match the contract', async () => {
    mockFetch(json(200, { data: { ...config, currency: 'rupees' } }));
    await expect(shopApi.config()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('placeOrder() posts JSON with the Idempotency-Key header', async () => {
    const placed = { code: 'AB12', statusToken: 'tok', totalMinor: 2500, deliveryFeeMinor: 0, paymentPreference: 'cod', upiUri: null };
    const fn = mockFetch(json(201, { data: placed }));
    const body: ShopOrderRequest = { idempotencyKey: ID, items: [{ variantId: ID, quantity: 1 }], fulfilment: 'pickup', paymentPreference: 'cod', customer: { name: 'Asha', phone: '+91 98765 43210' } };
    await expect(shopApi.placeOrder(body)).resolves.toEqual(placed);
    const o = init(fn);
    expect(o.method).toBe('POST');
    expect(o.headers['Idempotency-Key']).toBe(ID);
    expect(o.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(o.body as string)).toEqual(body);
    expect(o.credentials).toBe('omit');
  });

  it('orderStatus() sends the token in X-Order-Token, never in the URL', async () => {
    const status = { code: 'AB12', status: 'new', paymentState: 'awaiting', fulfilment: 'pickup', items: [{ name: 'Train', quantity: 1, lineTotalMinor: 2500 }], totalMinor: 2500, deliveryFeeMinor: 0 };
    const fn = mockFetch(json(200, { data: status }));
    await expect(shopApi.orderStatus('AB12', 'secret-token')).resolves.toEqual(status);
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/orders/AB12');
    expect(init(fn).headers['X-Order-Token']).toBe('secret-token');
  });

  it('facets() sends only the filters that are set', async () => {
    const facets = { total: 1, priceMinMinor: 1000, priceMaxMinor: 2500, inStock: 1, featured: 0, categories: [{ id: ID, count: 1 }] };
    const fn = mockFetch(json(200, { data: facets }));
    await expect(shopApi.facets({ minPrice: 1000, inStock: true })).resolves.toEqual(facets);
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/facets?minPrice=1000&inStock=1');
  });
  it('products() sends every filter, including a price of zero', async () => {
    const fn = mockFetch(json(200, { data: [], page: { cursor: null } }));
    await shopApi.products({ minPrice: 0, maxPrice: 500, inStock: false, featured: true, sort: 'new' });
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/products?minPrice=0&maxPrice=500&featured=1&sort=new');
  });
  it('bestSellers() returns the products in the order the shop ranked them', async () => {
    const fn = mockFetch(json(200, { data: [product] }));
    await expect(shopApi.bestSellers()).resolves.toEqual([product]);
    expect(fn.mock.calls[0]![0]).toBe('/api/v1/shop/best-sellers');
  });
});

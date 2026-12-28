import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shopOrderPlacedSchema, shopOrderStatusSchema, shopProductSchema, shopConfigSchema, type ShopOrderRequest } from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import { shopApi } from './shop-api';
import { createDemoShop } from './demo-adapter';
import { DEMO_PRODUCTS, DEMO_CATEGORIES } from './demo-catalogue';

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchSpy = vi.fn(async () => { throw new Error('network must not be used'); }); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => vi.unstubAllGlobals());

const uuid = () => crypto.randomUUID();
const variantOf = (name: string) => DEMO_PRODUCTS.flatMap((p) => p.variants.map((v) => ({ p, v }))).find((x) => x.p.name === name)!;
const request = (items: { variantId: string; quantity: number }[], over: Partial<ShopOrderRequest> = {}): ShopOrderRequest => ({
  idempotencyKey: uuid(), items, fulfilment: 'delivery', paymentPreference: 'upi',
  customer: { name: 'Demo Shopper', phone: '9876543210' }, address: { line1: '1 Test Lane', city: 'Mumbai', pincode: '400001' }, ...over,
});

describe('demo shop adapter', () => {
  it('has exactly the same method set as the live shop client', () => {
    expect(Object.keys(createDemoShop().api).sort()).toEqual(Object.keys(shopApi).sort());
  });

  it('serves a labelled, contract-valid catalogue with no network', async () => {
    const { api } = createDemoShop();
    const config = await api.config();
    expect(shopConfigSchema.safeParse(config).success).toBe(true);
    expect(config.name).toMatch(/demo/i);
    const cats = await api.categories();
    expect(cats).toHaveLength(3);
    expect(cats).toEqual(DEMO_CATEGORIES);
    const all = await api.products({ limit: 100 });
    expect(all.cursor).toBeNull();
    expect(all.products.length).toBe(12);
    for (const p of all.products) expect(shopProductSchema.safeParse(p).success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('covers the interesting shapes: multi-variant, out, low and in-store-only', () => {
    const variants = DEMO_PRODUCTS.flatMap((p) => p.variants);
    expect(DEMO_PRODUCTS.some((p) => p.variants.length > 1)).toBe(true);
    expect(variants.some((v) => v.stock === 'out')).toBe(true);
    expect(variants.some((v) => v.stock === 'low')).toBe(true);
    expect(variants.some((v) => !v.sellable)).toBe(true);
    for (const p of DEMO_PRODUCTS) expect(p.fromPriceMinor).toBe(Math.min(...p.variants.map((v) => v.priceMinor)));
  });

  it('filters by price, stock and featured with the same rules as the live shop', async () => {
    const { api } = createDemoShop();
    const names = async (f: Parameters<typeof api.products>[0]) => (await api.products({ limit: 100, ...f })).products.map((p) => p.name);
    expect(await names({ minPrice: 29900, maxPrice: 39900 })).toEqual(['Mini brick car', 'Jigsaw 100 pcs', 'Memory match cards']);
    const inStock = await names({ inStock: true });
    expect(inStock).not.toContain('Castle blocks'); // sold out
    expect(inStock).not.toContain('Magnetic tiles 40 pcs'); // sold in store only
    expect(inStock).toHaveLength(10);
    expect(await names({ featured: true })).toHaveLength(3);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('counts each filter choice with the other filters unchanged', async () => {
    const { api } = createDemoShop();
    const building = DEMO_CATEGORIES[0]!.id;
    const f = await api.facets({ category: building, inStock: true });
    expect(f.total).toBe(2);
    expect(f.inStock).toBe(2);
    expect(f.priceMinMinor).toBe(39900);
    expect(f.priceMaxMinor).toBe(149900);
    expect(f.categories.map((c) => c.count)).toEqual([2, 4, 4]);
    expect(await api.facets({ q: 'zzz' })).toMatchObject({ total: 0, priceMinMinor: 0, priceMaxMinor: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('has made-up best sellers', async () => {
    expect((await createDemoShop().api.bestSellers()).length).toBe(4);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('filters by search and category, sorts, and pages with a cursor', async () => {
    const { api } = createDemoShop();
    const bricks = await api.products({ q: 'brick' });
    expect(bricks.products.length).toBeGreaterThan(0);
    expect(bricks.products.every((p) => /brick/i.test(p.name))).toBe(true);
    const cat = DEMO_CATEGORIES[1]!;
    const inCat = await api.products({ category: cat.id });
    expect(inCat.products.length).toBeGreaterThan(0);
    expect(inCat.products.every((p) => p.categoryId === cat.id)).toBe(true);
    const asc = (await api.products({ sort: 'price_asc' })).products.map((p) => p.fromPriceMinor);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const desc = (await api.products({ sort: 'price_desc' })).products.map((p) => p.fromPriceMinor);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    const page1 = await api.products({ limit: 5 });
    expect(page1.products).toHaveLength(5);
    expect(page1.cursor).not.toBeNull();
    const page2 = await api.products({ limit: 5, cursor: page1.cursor! });
    const page3 = await api.products({ limit: 5, cursor: page2.cursor! });
    expect(page3.cursor).toBeNull();
    expect(new Set([...page1.products, ...page2.products, ...page3.products].map((p) => p.id)).size).toBe(12);
  });

  it('returns one product and 404s an unknown id like the live shop', async () => {
    const { api } = createDemoShop();
    const p = DEMO_PRODUCTS[0]!;
    expect((await api.product(p.id)).name).toBe(p.name);
    await expect(api.product(uuid())).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('placeOrder makes no network call, returns a DEMO- code, honest totals and no UPI link', async () => {
    const { api } = createDemoShop();
    const train = variantOf('Brick builder set 500 pcs'); // 1499 inclusive of 12% tax, below the free-delivery threshold? 2 x 1499 = 2998 -> free
    const car = variantOf('Mini brick car');
    const placed = await api.placeOrder(request([{ variantId: car.v.id, quantity: 1 }]));
    expect(shopOrderPlacedSchema.safeParse(placed).success).toBe(true);
    expect(placed.code.startsWith('DEMO-')).toBe(true);
    expect(placed.statusToken.length).toBeGreaterThan(8);
    expect(placed.upiUri).toBeNull();
    expect(placed.deliveryFeeMinor).toBe(4900); // 399 is below the free-delivery threshold
    expect(placed.totalMinor).toBe(car.v.priceMinor + 4900);
    const free = await api.placeOrder(request([{ variantId: train.v.id, quantity: 2 }]));
    expect(free.deliveryFeeMinor).toBe(0);
    expect(free.totalMinor).toBe(train.v.priceMinor * 2);
    const pickup = await api.placeOrder(request([{ variantId: car.v.id, quantity: 1 }], { fulfilment: 'pickup', paymentPreference: 'pickup', address: undefined }));
    expect(pickup.deliveryFeeMinor).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('replaying the same idempotency key returns the same demo order once', async () => {
    const { api } = createDemoShop();
    const v = variantOf('Mini brick car').v;
    const body = request([{ variantId: v.id, quantity: 1 }]);
    const a = await api.placeOrder(body);
    const b = await api.placeOrder(body);
    expect(b.code).toBe(a.code);
  });

  it('validates with the contract schema and refuses unavailable or out-of-stock lines per line', async () => {
    const { api } = createDemoShop();
    await expect(api.placeOrder(request([{ variantId: 'nope', quantity: 1 }]))).rejects.toMatchObject({ status: 422 });
    await expect(api.placeOrder(request([{ variantId: variantOf('Mini brick car').v.id, quantity: 1 }], { address: undefined }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const out = variantOf('Castle blocks').v;
    await expect(api.placeOrder(request([{ variantId: out.id, quantity: 1 }]))).rejects.toMatchObject({ status: 409, code: 'STOCK_CONFLICT', details: [out.id] });
    const store = variantOf('Magnetic tiles 40 pcs').v;
    await expect(api.placeOrder(request([{ variantId: store.id, quantity: 1 }]))).rejects.toMatchObject({ status: 422, code: 'ITEM_UNAVAILABLE', details: [store.id] });
    await expect(api.placeOrder(request([{ variantId: uuid(), quantity: 1 }]))).rejects.toBeInstanceOf(StorefrontApiError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('orderStatus reports a new demo order, needs its token, and unknown codes are not found', async () => {
    const { api, simulateConfirm } = createDemoShop();
    const v = variantOf('Plush dino').v;
    const placed = await api.placeOrder(request([{ variantId: v.id, quantity: 2 }]));
    const status = await api.orderStatus(placed.code, placed.statusToken);
    expect(shopOrderStatusSchema.safeParse(status).success).toBe(true);
    expect(status).toMatchObject({ code: placed.code, status: 'new', paymentState: 'awaiting', fulfilment: 'delivery', totalMinor: placed.totalMinor });
    expect(status.items[0]).toMatchObject({ quantity: 2, lineTotalMinor: v.priceMinor * 2 });
    await expect(api.orderStatus(placed.code, 'wrong-token')).rejects.toMatchObject({ status: 404 });
    await expect(api.orderStatus('DEMO-UNKNOWN', 'x')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    simulateConfirm(placed.code);
    expect(await api.orderStatus(placed.code, placed.statusToken)).toMatchObject({ status: 'confirmed', paymentState: 'confirmed' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('demo orders are per adapter instance: nothing leaks between sessions', async () => {
    const a = createDemoShop(), b = createDemoShop();
    const placed = await a.api.placeOrder(request([{ variantId: variantOf('Plush dino').v.id, quantity: 1 }]));
    await expect(b.api.orderStatus(placed.code, placed.statusToken)).rejects.toMatchObject({ status: 404 });
  });
});

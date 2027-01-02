import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shopOrderPlacedSchema, shopOrderStatusSchema, shopProductSchema, shopConfigSchema, type ShopOrderRequest } from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import { clearDemoShopOrders, DEMO_SHOP_SLUGS, getDemoShopOrder, listDemoShopOrders, saveDemoShopOrder, type DemoShopSlug } from '../lib/demo-shop-orders';
import { shopApi } from './shop-api';
import { createDemoShop } from './demo-adapter';
import { loadDemoCatalogue, type DemoCatalogue } from './demo-catalogues';

let fetchSpy: ReturnType<typeof vi.fn>;
beforeEach(() => { localStorage.clear(); clearDemoShopOrders(); fetchSpy = vi.fn(async () => { throw new Error('network must not be used'); }); vi.stubGlobal('fetch', fetchSpy); });
afterEach(() => vi.unstubAllGlobals());

const uuid = () => crypto.randomUUID();
async function shopFor(slug: DemoShopSlug = 'toys') {
  const catalogue = await loadDemoCatalogue(slug);
  return { slug, catalogue, ...createDemoShop(slug, catalogue) };
}
const variantOf = (c: DemoCatalogue, name: string) => c.products.flatMap((p) => p.variants.map((v) => ({ p, v }))).find((x) => x.p.name === name)!;
const firstSellable = (c: DemoCatalogue) => c.products.flatMap((p) => p.variants.map((v) => ({ p, v }))).find((x) => x.v.sellable && x.v.stock === 'in_stock')!;
const request = (items: { variantId: string; quantity: number }[], over: Partial<ShopOrderRequest> = {}): ShopOrderRequest => ({
  idempotencyKey: uuid(), items, fulfilment: 'delivery', paymentPreference: 'upi',
  customer: { name: 'Demo Shopper', phone: '9876543210' }, address: { line1: '1 Test Lane', city: 'Mumbai', pincode: '400001' }, ...over,
});

describe('demo shop adapter', () => {
  it('has exactly the same method set as the live shop client', async () => {
    expect(Object.keys((await shopFor()).api).sort()).toEqual(Object.keys(shopApi).sort());
  });

  it('serves a labelled, contract-valid catalogue with no network', async () => {
    const { api, catalogue } = await shopFor('toys');
    const config = await api.config();
    expect(shopConfigSchema.safeParse(config).success).toBe(true);
    expect(config.name).toMatch(/demo/i);
    expect(await api.categories()).toEqual(catalogue.categories);
    const all = await api.products({ limit: 100 });
    expect(all.cursor).toBeNull();
    expect(all.products.length).toBe(12);
    for (const p of all.products) expect(shopProductSchema.safeParse(p).success).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('filters by price, stock and featured with the same rules as the live shop', async () => {
    const { api } = await shopFor('toys');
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
    const { api, catalogue } = await shopFor('toys');
    const building = catalogue.categories[0]!.id;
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
    const { api } = await shopFor('toys');
    expect((await api.bestSellers()).length).toBe(4);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('filters by search and category, sorts, and pages with a cursor', async () => {
    const { api, catalogue } = await shopFor('toys');
    const bricks = await api.products({ q: 'brick' });
    expect(bricks.products.length).toBeGreaterThan(0);
    expect(bricks.products.every((p) => /brick/i.test(p.name))).toBe(true);
    const cat = catalogue.categories[1]!;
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
    const { api, catalogue } = await shopFor('toys');
    const p = catalogue.products[0]!;
    expect((await api.product(p.id)).name).toBe(p.name);
    await expect(api.product(uuid())).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('placeOrder makes no network call, returns a DEMO- code, honest totals and no UPI link', async () => {
    const { api, catalogue } = await shopFor('toys');
    const train = variantOf(catalogue, 'Brick builder set 500 pcs');
    const car = variantOf(catalogue, 'Mini brick car');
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

  it.each(DEMO_SHOP_SLUGS)('%s: placing an order stores a new, awaiting-payment record that carries the register SKU and tax', async (slug) => {
    const { api, catalogue } = await shopFor(slug);
    const pick = firstSellable(catalogue);
    const placed = await api.placeOrder(request([{ variantId: pick.v.id, quantity: 2 }], { customer: { name: 'Asha Demo', phone: '9000000000', email: 'asha@example.test' } }));
    const stored = getDemoShopOrder(slug, placed.code)!;
    expect(stored).toMatchObject({
      code: placed.code, slug, status: 'new', paymentState: 'awaiting', paymentPreference: 'upi', fulfilment: 'delivery',
      customerName: 'Asha Demo', customerPhone: '9000000000', customerEmail: 'asha@example.test', saleOrderId: null, cancelReason: null,
      totalMinor: placed.totalMinor, deliveryFeeMinor: placed.deliveryFeeMinor, statusToken: placed.statusToken,
    });
    expect(stored.address).toMatchObject({ line1: '1 Test Lane', city: 'Mumbai' });
    expect(stored.items).toHaveLength(1);
    expect(stored.items[0]).toMatchObject({ sku: catalogue.skuByVariantId[pick.v.id], quantity: 2, unitPriceMinor: pick.v.priceMinor, taxMode: 'inclusive', taxRateBps: pick.v.taxRateBps });
    expect(stored.items[0]!.lineTotalMinor).toBe(stored.items[0]!.taxableMinor + stored.items[0]!.taxMinor);
    expect(stored.subtotalMinor + stored.deliveryFeeMinor).toBe(stored.totalMinor);
  });

  it('replaying the same idempotency key, even after a reload, returns the same demo order once', async () => {
    const first = await shopFor('toys');
    const v = variantOf(first.catalogue, 'Mini brick car').v;
    const body = request([{ variantId: v.id, quantity: 1 }]);
    const a = await first.api.placeOrder(body);
    const afterReload = await shopFor('toys'); // a new adapter instance, the way a reloaded page starts
    const b = await afterReload.api.placeOrder(body);
    expect(b.code).toBe(a.code);
    expect(b.statusToken).toBe(a.statusToken);
    expect(listDemoShopOrders('toys')).toHaveLength(1);
  });

  it('validates with the contract schema and refuses unavailable or out-of-stock lines per line', async () => {
    const { api, catalogue } = await shopFor('toys');
    await expect(api.placeOrder(request([{ variantId: 'nope', quantity: 1 }]))).rejects.toMatchObject({ status: 422 });
    await expect(api.placeOrder(request([{ variantId: variantOf(catalogue, 'Mini brick car').v.id, quantity: 1 }], { address: undefined }))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const out = variantOf(catalogue, 'Castle blocks').v;
    await expect(api.placeOrder(request([{ variantId: out.id, quantity: 1 }]))).rejects.toMatchObject({ status: 409, code: 'STOCK_CONFLICT', details: [out.id] });
    const store = variantOf(catalogue, 'Magnetic tiles 40 pcs').v;
    await expect(api.placeOrder(request([{ variantId: store.id, quantity: 1 }]))).rejects.toMatchObject({ status: 422, code: 'ITEM_UNAVAILABLE', details: [store.id] });
    await expect(api.placeOrder(request([{ variantId: uuid(), quantity: 1 }]))).rejects.toBeInstanceOf(StorefrontApiError);
    expect(listDemoShopOrders('toys')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('orderStatus reads the stored order, needs its token, and unknown codes are not found', async () => {
    const { api, catalogue } = await shopFor('toys');
    const v = variantOf(catalogue, 'Plush dino').v;
    const placed = await api.placeOrder(request([{ variantId: v.id, quantity: 2 }]));
    const status = await api.orderStatus(placed.code, placed.statusToken);
    expect(shopOrderStatusSchema.safeParse(status).success).toBe(true);
    expect(status).toMatchObject({ code: placed.code, status: 'new', paymentState: 'awaiting', fulfilment: 'delivery', totalMinor: placed.totalMinor });
    expect(status.items[0]).toMatchObject({ quantity: 2, lineTotalMinor: v.priceMinor * 2 });
    await expect(api.orderStatus(placed.code, 'wrong-token')).rejects.toMatchObject({ status: 404 });
    await expect(api.orderStatus('DEMO-UNKNOWN', 'x')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows a change the merchant demo makes to the stored order, and survives a reload", async () => {
    const { api, catalogue } = await shopFor('toys');
    const placed = await api.placeOrder(request([{ variantId: variantOf(catalogue, 'Plush dino').v.id, quantity: 1 }]));
    saveDemoShopOrder({ ...getDemoShopOrder('toys', placed.code)!, status: 'confirmed', paymentState: 'confirmed' });
    expect(await api.orderStatus(placed.code, placed.statusToken)).toMatchObject({ status: 'confirmed', paymentState: 'confirmed' });
    const reloaded = await shopFor('toys');
    expect(await reloaded.api.orderStatus(placed.code, placed.statusToken)).toMatchObject({ status: 'confirmed' });
    saveDemoShopOrder({ ...getDemoShopOrder('toys', placed.code)!, status: 'cancelled', cancelReason: 'Out of stock' });
    expect(await reloaded.api.orderStatus(placed.code, placed.statusToken)).toMatchObject({ status: 'cancelled' });
  });

  it("an outlet's orders are not visible from another outlet's shop", async () => {
    const toys = await shopFor('toys'), grocers = await shopFor('grocers');
    const placed = await toys.api.placeOrder(request([{ variantId: variantOf(toys.catalogue, 'Plush dino').v.id, quantity: 1 }]));
    await expect(grocers.api.orderStatus(placed.code, placed.statusToken)).rejects.toMatchObject({ status: 404 });
  });
});

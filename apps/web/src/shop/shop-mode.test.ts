import { describe, expect, it } from 'vitest';
import { parseDemoPath, selectShopMode, shopBasename } from './shop-mode';

describe('selectShopMode', () => {
  it('only the explicit /shop/demo path selects the demo shop', () => {
    expect(selectShopMode('/shop/demo')).toBe('demo');
    expect(selectShopMode('/shop/demo/')).toBe('demo');
    expect(selectShopMode('/shop/demo/products')).toBe('demo');
    expect(selectShopMode('/shop/demo/order/DEMO-ABC')).toBe('demo');
  });
  it('the live shop paths never select the demo shop', () => {
    for (const p of ['/shop', '/shop/', '/shop/products', '/shop/p/123', '/shop/cart', '/shop/checkout', '/shop/order/SO-1', '/shop/demonstration', '/shop/demos', '/shop/x/demo', '/SHOP/demo', '/', '/demo', '/demo/toys']) {
      expect(selectShopMode(p), p).toBe('live');
    }
  });
  it('uses a different router basename per mode', () => {
    expect(shopBasename('live')).toBe('/shop');
    expect(shopBasename('demo')).toBe('/shop/demo');
  });
  it('scopes the demo basename to the outlet', () => {
    expect(shopBasename('demo', 'grocers')).toBe('/shop/demo/grocers');
    expect(shopBasename('live', 'grocers')).toBe('/shop');
  });
});

describe('parseDemoPath', () => {
  it('reads the outlet from the first segment after /shop/demo', () => {
    expect(parseDemoPath('/shop/demo/grocers')).toEqual({ slug: 'grocers' });
    expect(parseDemoPath('/shop/demo/grocers/')).toEqual({ slug: 'grocers' });
    expect(parseDemoPath('/shop/demo/electronics/products')).toEqual({ slug: 'electronics' });
    expect(parseDemoPath('/shop/demo/mall/order/DEMO-ABC')).toEqual({ slug: 'mall' });
  });
  it('treats the bare demo path as a redirect to the default outlet', () => {
    expect(parseDemoPath('/shop/demo')).toEqual({ slug: null, bare: true });
    expect(parseDemoPath('/shop/demo/')).toEqual({ slug: null, bare: true });
  });
  it('flags anything else under /shop/demo as an unknown outlet', () => {
    expect(parseDemoPath('/shop/demo/nope')).toEqual({ slug: null, bare: false });
    expect(parseDemoPath('/shop/demo/classic')).toEqual({ slug: null, bare: false });
    expect(parseDemoPath('/shop/demo/products')).toEqual({ slug: null, bare: false });
    expect(parseDemoPath('/shop/demo/TOYS')).toEqual({ slug: null, bare: false });
  });
  it('never reports an outlet for a live path', () => {
    for (const p of ['/shop', '/shop/toys', '/shop/demograph', '/shop/demos/toys', '/', '/shop/x/demo/toys']) expect(parseDemoPath(p), p).toEqual({ slug: null, bare: false });
  });
});

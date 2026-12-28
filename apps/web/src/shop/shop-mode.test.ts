import { describe, expect, it } from 'vitest';
import { selectShopMode, shopBasename } from './shop-mode';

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
});

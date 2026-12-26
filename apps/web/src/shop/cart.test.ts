import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'shop-cart-v1';
const fresh = async () => { vi.resetModules(); return (await import('./cart')).useCart; };
const V1 = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const V2 = '1c0f0f8e-7c1a-4a39-8d6e-8e0f0c3f3a11';

describe('useCart', () => {
  beforeEach(() => localStorage.clear());

  it('add merges quantities for the same variant', async () => {
    const useCart = await fresh();
    useCart.getState().add(V1);
    useCart.getState().add(V1, 2);
    useCart.getState().add(V2);
    expect(useCart.getState().lines).toEqual([{ variantId: V1, quantity: 3 }, { variantId: V2, quantity: 1 }]);
  });

  it('caps a line at 20', async () => {
    const useCart = await fresh();
    useCart.getState().add(V1, 15);
    useCart.getState().add(V1, 15);
    expect(useCart.getState().lines[0]?.quantity).toBe(20);
    useCart.getState().setQty(V1, 99);
    expect(useCart.getState().lines[0]?.quantity).toBe(20);
  });

  it('setQty to 0 removes the line, and remove/clear work', async () => {
    const useCart = await fresh();
    useCart.getState().add(V1, 2);
    useCart.getState().add(V2, 1);
    useCart.getState().setQty(V1, 0);
    expect(useCart.getState().lines).toEqual([{ variantId: V2, quantity: 1 }]);
    useCart.getState().remove(V2);
    expect(useCart.getState().lines).toEqual([]);
    useCart.getState().add(V1);
    useCart.getState().clear();
    expect(useCart.getState().lines).toEqual([]);
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual([]);
  });

  it('ignores non-integer or non-positive quantities passed to add', async () => {
    const useCart = await fresh();
    useCart.getState().add(V1, 0);
    useCart.getState().add(V1, -2);
    useCart.getState().add(V1, 1.5);
    expect(useCart.getState().lines).toEqual([]);
  });

  it('starts empty when storage holds corrupt JSON', async () => {
    localStorage.setItem(KEY, '{not json');
    const useCart = await fresh();
    expect(useCart.getState().lines).toEqual([]);
  });

  it('drops malformed entries, fixes quantities and merges duplicates from storage', async () => {
    localStorage.setItem(KEY, JSON.stringify([
      { variantId: V1, quantity: 500 }, { variantId: V1, quantity: 2 }, { variantId: 7, quantity: 1 }, { variantId: V2, quantity: 0 }, 'x', null,
    ]));
    const useCart = await fresh();
    expect(useCart.getState().lines).toEqual([{ variantId: V1, quantity: 20 }]);
  });

  it('persists across a reload', async () => {
    const first = await fresh();
    first.getState().add(V1, 4);
    const second = await fresh();
    expect(second.getState().lines).toEqual([{ variantId: V1, quantity: 4 }]);
  });

  it('keeps working in memory when storage is blocked', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const useCart = await fresh();
    expect(() => useCart.getState().add(V1)).not.toThrow();
    expect(useCart.getState().lines).toHaveLength(1);
    spy.mockRestore();
  });

  it('add() reports whether the cart changed', async () => {
    const useCart = await fresh();
    expect(useCart.getState().add(V1, 20)).toBe(true);
    expect(useCart.getState().add(V1)).toBe(false);
    expect(useCart.getState().add(V1, 0)).toBe(false);
    useCart.setState({ lines: Array.from({ length: 30 }, (_, i) => ({ variantId: `v${i}`, quantity: 1 })) });
    expect(useCart.getState().add(V2)).toBe(false);
    expect(useCart.getState().lines).toHaveLength(30);
  });
});

describe('cart productId', () => {
  beforeEach(() => localStorage.clear());
  it('remembers which product a variant came from and survives reload', async () => {
    const useCart = await fresh();
    useCart.getState().add(V1, 1, 'prod-1');
    useCart.getState().add(V2);
    expect(useCart.getState().lines).toEqual([{ variantId: V1, quantity: 1, productId: 'prod-1' }, { variantId: V2, quantity: 1 }]);
    const again = await fresh();
    expect(again.getState().lines[0]).toEqual({ variantId: V1, quantity: 1, productId: 'prod-1' });
  });
});

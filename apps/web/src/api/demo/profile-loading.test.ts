import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DemoProfile, DemoSeed } from './profiles/types';

const stub = (): DemoProfile => ({
  slug: 'toys', checklist: ['x'],
  build: () => ({
    org: { id: 'o', name: 'Stub Shop (sample)', currency: 'INR', locale: 'en-IN', defaultTaxRateBps: 0, taxInclusive: false },
    stores: [{ id: 'st1', name: 'Only store', active: true, code: 'ONLY' }], registers: [{ id: 'rg1', storeId: 'st1', name: 'Till', active: true }],
    team: [{ id: '00000000-0000-4000-8000-000000000030', name: 'Owner', email: 'o@demo.invalid', role: 'owner', status: 'active', storeIds: ['st1'] }],
    categories: [], products: [{ id: 'p1', name: 'Stub item', active: true, variants: [{ id: 'v1', productId: 'p1', name: 'Default', sku: 'S1', barcode: '111', priceMinor: 1000, currency: 'INR', trackStock: true }] }],
    inventory: [{ variantId: 'v1', storeId: 'st1', onHand: 5, lowStockThreshold: 1 }], customers: [], orders: [], serialItems: [], inventoryBatches: [], bundles: [],
  } satisfies DemoSeed),
});
vi.mock('./profiles/index', async (orig) => {
  const real = await orig<typeof import('./profiles/index')>();
  return { ...real, loadDemoProfile: async (slug: string) => (slug === 'toys' ? stub() : real.loadDemoProfile(slug as never)) };
});

import { demoApi, demoControls } from './service';

describe('demo service profiles', () => {
  beforeEach(async () => { sessionStorage.clear(); await demoControls.loadProfile('classic'); });

  it('classic keeps the original demo shop', async () => {
    expect(demoControls.profileSlug()).toBe('classic');
    const me = await demoApi.me();
    expect(me.organization?.name).toBe('Demo Retail Co. (sample)');
    expect((await demoApi.listAllProducts()).length).toBe(12);
  });
  it('switching shops leaves nothing of the previous shop behind', async () => {
    await demoControls.loadProfile('toys');
    expect(demoControls.profileSlug()).toBe('toys');
    expect((await demoApi.me()).organization?.name).toBe('Stub Shop (sample)');
    const products = await demoApi.listAllProducts();
    expect(products.map((p) => p.name)).toEqual(['Stub item']);
    expect(await demoApi.listOrders({ storeId: "st1" })).toEqual([]);
    await demoControls.loadProfile('classic');
    expect((await demoApi.listAllProducts()).length).toBe(12);
  });
  it('reset restores the active shop to its seed', async () => {
    await demoControls.loadProfile('toys');
    await demoApi.adjustInventory({ storeId: "st1", variantId: "v1", delta: -3, reason: "damage" }, "k1");
    expect((await demoApi.listInventory('st1'))[0]?.onHand).toBe(2);
    await demoControls.reset();
    expect((await demoApi.listInventory('st1'))[0]?.onHand).toBe(5);
    expect(demoControls.profileSlug()).toBe('toys');
  });
  it('still loads and works when sessionStorage rejects writes', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    try {
      await demoControls.loadProfile('toys');
      expect((await demoApi.listAllProducts()).length).toBe(1);
    } finally { spy.mockRestore(); }
  });
});

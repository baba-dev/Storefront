import { describe, expect, it } from 'vitest';
import { loadDemoProfile } from '../../api/demo/profiles';
import { DEMO_SHOP_SLUGS } from '../../lib/demo-shop-orders';
import { loadDemoCatalogue } from './index';

const NOW = new Date('2026-12-28T00:00:00Z');

describe.each(DEMO_SHOP_SLUGS)('demo catalogue: %s', (slug) => {
  it("every shop variant matches the outlet's register demo", async () => {
    const cat = await loadDemoCatalogue(slug);
    const seed = (await loadDemoProfile(slug)).build(NOW);
    const bySku = new Map(seed.products.flatMap((p) => p.variants.map((v) => [v.sku, { product: p, variant: v }] as const)));
    for (const product of cat.products) {
      for (const variant of product.variants) {
        const sku = cat.skuByVariantId[variant.id];
        expect(sku, `${product.name} has a register SKU`).toBeTruthy();
        const hit = bySku.get(sku!);
        expect(hit, `${sku} exists in the ${slug} register demo`).toBeDefined();
        expect(product.name).toBe(hit!.product.name);
        expect(variant.name).toBe(hit!.variant.name);
        expect(variant.priceMinor).toBe(hit!.variant.priceMinor);
      }
    }
  });

  it('shows register-only items as store-only', async () => {
    const cat = await loadDemoCatalogue(slug);
    const seed = (await loadDemoProfile(slug)).build(NOW);
    const idBySku = new Map(Object.entries(cat.skuByVariantId).map(([id, sku]) => [sku, id]));
    const variants = new Map(cat.products.flatMap((p) => p.variants.map((v) => [v.id, v] as const)));
    for (const v of seed.products.flatMap((p) => p.variants)) {
      const registerOnly = v.isBundle || v.trackingMode === 'serial' || v.batchTracking || v.measurementMode === 'weighted' || v.trackStock === false;
      const shopId = idBySku.get(v.sku);
      if (registerOnly && shopId) expect(variants.get(shopId)!.sellable, `${v.sku} must be store-only`).toBe(false);
    }
  });

  it('has 10 to 14 products in at least two categories, with low, out and store-only variants', async () => {
    const cat = await loadDemoCatalogue(slug);
    expect(cat.products.length).toBeGreaterThanOrEqual(10);
    expect(cat.products.length).toBeLessThanOrEqual(14);
    expect(new Set(cat.products.map((p) => p.categoryId)).size).toBeGreaterThanOrEqual(2);
    const variants = cat.products.flatMap((p) => p.variants);
    expect(variants.some((v) => v.stock === 'low')).toBe(true);
    expect(variants.some((v) => v.stock === 'out')).toBe(true);
    expect(variants.some((v) => !v.sellable)).toBe(true);
    expect(variants.some((v) => v.sellable && v.stock === 'in_stock')).toBe(true);
    for (const p of cat.products) expect(cat.categories.some((c) => c.id === p.categoryId)).toBe(true);
  });

  it('fills the whole home page: a headline, featured products and best sellers a shopper can buy', async () => {
    const cat = await loadDemoCatalogue(slug);
    expect(cat.config.heroTitle.length).toBeGreaterThan(0);
    expect(cat.config.heroTagline).toMatch(/made-up/);
    expect(cat.products.filter((p) => p.featured)).toHaveLength(3);
    expect(cat.bestSellers).toHaveLength(4);
    for (const p of [...cat.bestSellers, ...cat.products.filter((x) => x.featured)]) expect(p.variants.some((v) => v.sellable && v.stock !== 'out'), p.name).toBe(true);
  });

  it('is labelled as a demo and carries no real contact or payment details', async () => {
    const { config, name } = await loadDemoCatalogue(slug);
    expect(config.name).toBe(name);
    expect(config.name.endsWith(' (demo)')).toBe(true);
    expect(config.currency).toBe('INR');
    expect(`${config.contactText} ${config.policyText}`).toMatch(/demonstration|demo/i);
    expect(`${config.contactText} ${config.policyText}`).not.toMatch(/@|\d{10}/);
  });

  it('uses ids that are unique and never shared with another outlet', async () => {
    const cat = await loadDemoCatalogue(slug);
    const ids = [...cat.categories.map((c) => c.id), ...cat.products.map((p) => p.id), ...cat.products.flatMap((p) => p.variants.map((v) => v.id))];
    expect(new Set(ids).size).toBe(ids.length);
    for (const other of DEMO_SHOP_SLUGS.filter((s) => s !== slug)) {
      const o = await loadDemoCatalogue(other);
      const otherIds = new Set([...o.categories.map((c) => c.id), ...o.products.map((p) => p.id)]);
      expect(ids.some((id) => otherIds.has(id))).toBe(false);
    }
  });
});

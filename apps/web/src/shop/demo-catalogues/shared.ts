import type { ShopCategory, ShopConfig, ShopProduct, ShopStockState } from '@storefront/contracts';

/**
 * Static, entirely fictional catalogues for the demo shops, one per demo outlet. They live in the shop directory (each loaded only
 * for its own /shop/demo/<slug>) so the public shop never imports register code. Names, SKUs and prices match the outlet's register
 * demo by value (a test enforces it), but nothing is imported from it. Money is integer minor units (paise).
 */
export type VariantSpec = { name?: string; sku: string; priceMinor: number; stock?: ShopStockState; sellable?: boolean };
export type ProductSpec = { name: string; category: string; description: string; taxBps: number; featured?: boolean; variants: VariantSpec[] };
export type OutletSpec = {
  /** Namespaces generated ids so no two outlets ever share one. 0 is the toys shop. */
  ns: number;
  name: string;
  categories: string[];
  delivery: { feeMinor: number; freeOverMinor: number | null };
  hero: { title: string; tagline: string };
  products: ProductSpec[];
  /** SKUs, best first. Made up like everything else: a demo has no sales to rank. */
  bestSellers: string[];
};

export type DemoCatalogue = {
  name: string;
  config: ShopConfig;
  categories: ShopCategory[];
  /** Newest first: the "new" sort keeps this order. */
  products: ShopProduct[];
  bestSellers: ShopProduct[];
  /** The register SKU behind each shop variant, so a demo order can be matched to the outlet's merchant demo. */
  skuByVariantId: Record<string, string>;
};

const makeId = (ns: number) => (kind: number, n: number) => `de0a${String(ns).padStart(4, '0')}-0000-4000-8000-${String(kind * 1000 + n).padStart(12, '0')}`;

export function buildCatalogue(spec: OutletSpec): DemoCatalogue {
  const id = makeId(spec.ns);
  const categories: ShopCategory[] = spec.categories.map((name, i) => ({ id: id(1, i + 1), name }));
  const categoryId = (name: string): string => {
    const found = categories.find((c) => c.name === name);
    if (!found) throw new Error(`Unknown demo category: ${name}`);
    return found.id;
  };
  const skuByVariantId: Record<string, string> = {};
  const products = spec.products.map((p, index): ShopProduct => {
    const pn = index + 1;
    const variants = p.variants.map((v, i) => {
      const variantId = id(3, pn * 10 + i);
      skuByVariantId[variantId] = v.sku;
      return {
        id: variantId, name: v.name ?? 'Default', priceMinor: v.priceMinor, taxMode: 'inclusive' as const, taxRateBps: p.taxBps,
        stock: v.stock ?? ('in_stock' as ShopStockState), sellable: v.sellable ?? true,
      };
    });
    return {
      id: id(2, pn), name: p.name, description: p.description, categoryId: categoryId(p.category), imageUrl: null, currency: 'INR',
      fromPriceMinor: Math.min(...variants.map((v) => v.priceMinor)), featured: p.featured ?? false, variants,
    };
  });
  const bestSellers = spec.bestSellers.map((sku) => {
    const found = products.find((p) => p.variants.some((v) => skuByVariantId[v.id] === sku));
    if (!found) throw new Error(`Unknown demo best seller: ${sku}`);
    return found;
  });
  const name = `${spec.name} (demo)`;
  const config: ShopConfig = {
    name, currency: 'INR', deliveryFeeMinor: spec.delivery.feeMinor, freeDeliveryOverMinor: spec.delivery.freeOverMinor,
    pickupEnabled: true, codEnabled: true, upiEnabled: true,
    heroTitle: spec.hero.title, heroTagline: spec.hero.tagline,
    contactText: 'This is a demonstration shop with made-up products. Nobody is behind this page, so nothing you do here will be read or answered.',
    policyText: 'Demo shop. Nothing on this site can be ordered, and no payment is ever needed.',
  };
  return { name, config, categories, products, bestSellers, skuByVariantId };
}

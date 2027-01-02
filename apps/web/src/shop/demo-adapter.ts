import {
  shopOrderRequestSchema,
  type ShopOrderPlaced, type ShopOrderRequest, type ShopOrderStatus, type ShopProduct, type ShopVariant,
} from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import { getDemoShopOrder, listDemoShopOrders, saveDemoShopOrder, type DemoShopOrder, type DemoShopOrderItem, type DemoShopSlug } from '../lib/demo-shop-orders';
import { estimateLine } from './pricing';
import type { DemoCatalogue } from './demo-catalogues';
import type { ProductFilters, ProductQuery, ShopApi } from './shop-api';

/**
 * The demo shop's client. It has the same methods and return types as `shopApi` but never touches the network: the catalogue is
 * a static fictional module and demo orders are written to the shared browser store (see lib/demo-shop-orders), which is how the
 * same outlet's merchant demo sees them. Demo orders never reach a server and expire after 24 hours.
 */
export const DEMO_CODE_PREFIX = 'DEMO-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const fail = (code: string, message: string, status: number, details?: unknown) => new StorefrontApiError(code, message, status, details);

function randomText(length: number, alphabet: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const buyable = (p: ShopProduct) => p.variants.some((v) => v.sellable && v.stock !== 'out');

const toStatus = (o: DemoShopOrder): ShopOrderStatus => ({
  code: o.code, status: o.status, paymentState: o.paymentState, fulfilment: o.fulfilment,
  items: o.items.map((i) => ({ name: i.name, quantity: i.quantity, lineTotalMinor: i.lineTotalMinor })),
  totalMinor: o.totalMinor, deliveryFeeMinor: o.deliveryFeeMinor,
});

export function createDemoShop(slug: DemoShopSlug, catalogue: DemoCatalogue) {
  const { products: PRODUCTS, categories: CATEGORIES, config: CONFIG, skuByVariantId } = catalogue;
  const variants = new Map<string, { product: ShopProduct; variant: ShopVariant }>();
  for (const product of PRODUCTS) for (const variant of product.variants) variants.set(variant.id, { product, variant });

  /** The live shop's filter rules (apps/api/src/shop-filters.ts). `omit` leaves one filter out, for that filter's own counts. */
  function matching(f: ProductFilters, omit?: 'category' | 'price' | 'inStock' | 'featured'): ShopProduct[] {
    const q = (f.q ?? '').trim().toLowerCase();
    return PRODUCTS.filter((p) => (!q || p.name.toLowerCase().includes(q))
      && (omit === 'category' || !f.category || p.categoryId === f.category)
      && (omit === 'price' || (p.fromPriceMinor >= (f.minPrice ?? 0) && p.fromPriceMinor <= (f.maxPrice ?? Infinity)))
      && (omit === 'inStock' || !f.inStock || buyable(p))
      && (omit === 'featured' || !f.featured || p.featured));
  }

  const placedOf = (o: DemoShopOrder): ShopOrderPlaced => ({
    code: o.code, statusToken: o.statusToken, totalMinor: o.totalMinor, deliveryFeeMinor: o.deliveryFeeMinor, paymentPreference: o.paymentPreference, upiUri: null,
  });

  const api: ShopApi = {
    async config() { return structuredClone(CONFIG); },
    async categories() { return structuredClone(CATEGORIES); },
    async products(params: ProductQuery = {}) {
      let list = matching(params);
      if (params.sort === 'price_asc') list = [...list].sort((a, b) => a.fromPriceMinor - b.fromPriceMinor || a.name.localeCompare(b.name));
      else if (params.sort === 'price_desc') list = [...list].sort((a, b) => b.fromPriceMinor - a.fromPriceMinor || a.name.localeCompare(b.name));
      const limit = Math.min(MAX_LIMIT, Math.max(1, params.limit ?? DEFAULT_LIMIT));
      const offset = Math.max(0, Number.parseInt(params.cursor ?? '0', 10) || 0);
      const page = list.slice(offset, offset + limit);
      return { products: structuredClone(page), cursor: offset + limit < list.length ? String(offset + limit) : null };
    },
    async facets(filters: ProductFilters = {}) {
      const prices = matching(filters, 'price').map((p) => p.fromPriceMinor);
      const anyCategory = matching(filters, 'category');
      return {
        total: matching(filters).length,
        priceMinMinor: prices.length ? Math.min(...prices) : 0, priceMaxMinor: prices.length ? Math.max(...prices) : 0,
        inStock: matching(filters, 'inStock').filter(buyable).length, featured: matching(filters, 'featured').filter((p) => p.featured).length,
        categories: CATEGORIES.map((c) => ({ id: c.id, count: anyCategory.filter((p) => p.categoryId === c.id).length })),
      };
    },
    async bestSellers() { return structuredClone(catalogue.bestSellers); },
    async product(productId: string) {
      const found = PRODUCTS.find((p) => p.id === productId);
      if (!found) throw fail('NOT_FOUND', 'Product not found.', 404);
      return structuredClone(found);
    },
    async placeOrder(body: ShopOrderRequest): Promise<ShopOrderPlaced> {
      const parsed = shopOrderRequestSchema.safeParse(body);
      if (!parsed.success) throw fail('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'The order could not be read.', 422);
      const request = parsed.data;
      const earlier = listDemoShopOrders(slug).find((o) => o.idempotencyKey === request.idempotencyKey);
      if (earlier) return placedOf(earlier);
      if (request.paymentPreference === 'pickup' && request.fulfilment !== 'pickup') throw fail('VALIDATION_ERROR', 'Pay at pickup needs store pickup.', 422);
      if (new Set(request.items.map((i) => i.variantId)).size !== request.items.length) throw fail('VALIDATION_ERROR', 'Each item may appear only once.', 422);

      const gone = request.items.filter((i) => !variants.get(i.variantId)?.variant.sellable).map((i) => i.variantId);
      if (gone.length) throw fail('ITEM_UNAVAILABLE', 'Some items are no longer available in the shop. Remove them and try again.', 422, gone);
      const short = request.items.filter((i) => variants.get(i.variantId)!.variant.stock === 'out').map((i) => i.variantId);
      if (short.length) throw fail('STOCK_CONFLICT', 'Some items do not have enough stock left.', 409, short);

      // Same pricing as the server and the cart estimate: calculateLine per line, pickup and "free over" waive the fee.
      const items: DemoShopOrderItem[] = request.items.map((i) => {
        const { product, variant } = variants.get(i.variantId)!;
        const line = estimateLine(variant.priceMinor, i.quantity, variant.taxMode, variant.taxRateBps);
        return {
          sku: skuByVariantId[variant.id] ?? '', name: product.variants.length > 1 ? `${product.name} · ${variant.name}` : product.name,
          quantity: i.quantity, unitPriceMinor: variant.priceMinor, lineTotalMinor: line.totalMinor,
          taxMode: variant.taxMode, taxRateBps: variant.taxRateBps, taxMinor: line.taxMinor, taxableMinor: line.totalMinor - line.taxMinor,
        };
      });
      const itemsMinor = items.reduce((sum, i) => sum + i.lineTotalMinor, 0);
      const free = CONFIG.freeDeliveryOverMinor;
      const deliveryFeeMinor = request.fulfilment === 'pickup' || (free !== null && itemsMinor >= free) ? 0 : CONFIG.deliveryFeeMinor;

      let code: string;
      do code = DEMO_CODE_PREFIX + randomText(8, CODE_ALPHABET); while (getDemoShopOrder(slug, code));
      const token = 'demo-' + randomText(24, CODE_ALPHABET.toLowerCase() + '0123456789');
      const now = Date.now();
      const order: DemoShopOrder = {
        code, statusToken: token, idempotencyKey: request.idempotencyKey, slug, createdAt: now, updatedAt: now,
        status: 'new', paymentState: 'awaiting', paymentPreference: request.paymentPreference, fulfilment: request.fulfilment,
        customerName: request.customer.name, customerPhone: request.customer.phone, customerEmail: request.customer.email ?? null,
        address: request.fulfilment === 'delivery' ? request.address ?? null : null,
        items, subtotalMinor: itemsMinor, deliveryFeeMinor, totalMinor: itemsMinor + deliveryFeeMinor, saleOrderId: null, cancelReason: null,
      };
      saveDemoShopOrder(order);
      // No real payment instructions in the demo: upiUri is always null.
      return placedOf(order);
    },
    async orderStatus(code: string, token: string) {
      const order = getDemoShopOrder(slug, code);
      if (!order || order.statusToken !== token) throw fail('NOT_FOUND', 'Order not found.', 404);
      return structuredClone(toStatus(order));
    },
  };

  return { api };
}

export type DemoShop = ReturnType<typeof createDemoShop>;

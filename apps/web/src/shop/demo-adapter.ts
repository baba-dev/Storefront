import {
  shopOrderRequestSchema,
  type ShopOrderPlaced, type ShopOrderRequest, type ShopOrderStatus, type ShopProduct, type ShopVariant,
} from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';
import { estimateLine } from './pricing';
import { DEMO_BEST_SELLERS, DEMO_CATEGORIES, DEMO_CONFIG, DEMO_PRODUCTS } from './demo-catalogue';
import type { ProductFilters, ProductQuery, ShopApi } from './shop-api';

/**
 * The demo shop's client. It has the same methods and return types as `shopApi` but never touches the network: the catalogue is
 * a static fictional data module and demo orders live in this instance's memory only (not storage, not a server).
 * Every instance starts empty, so demo orders never survive a reload and never reach a real shop.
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

/** The live shop's filter rules (apps/api/src/shop-filters.ts). `omit` leaves one filter out, for that filter's own counts. */
function matching(f: ProductFilters, omit?: 'category' | 'price' | 'inStock' | 'featured'): ShopProduct[] {
  const q = (f.q ?? '').trim().toLowerCase();
  return DEMO_PRODUCTS.filter((p) => (!q || p.name.toLowerCase().includes(q))
    && (omit === 'category' || !f.category || p.categoryId === f.category)
    && (omit === 'price' || (p.fromPriceMinor >= (f.minPrice ?? 0) && p.fromPriceMinor <= (f.maxPrice ?? Infinity)))
    && (omit === 'inStock' || !f.inStock || buyable(p))
    && (omit === 'featured' || !f.featured || p.featured));
}
const buyable = (p: ShopProduct) => p.variants.some((v) => v.sellable && v.stock !== 'out');

type DemoOrder = { status: ShopOrderStatus; token: string; placed: ShopOrderPlaced };

export function createDemoShop() {
  const orders = new Map<string, DemoOrder>();
  const byKey = new Map<string, string>(); // idempotency key -> code
  const variants = new Map<string, { product: ShopProduct; variant: ShopVariant }>();
  for (const product of DEMO_PRODUCTS) for (const variant of product.variants) variants.set(variant.id, { product, variant });

  const api: ShopApi = {
    async config() { return structuredClone(DEMO_CONFIG); },
    async categories() { return structuredClone(DEMO_CATEGORIES); },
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
        categories: DEMO_CATEGORIES.map((c) => ({ id: c.id, count: anyCategory.filter((p) => p.categoryId === c.id).length })),
      };
    },
    async bestSellers() { return structuredClone(DEMO_BEST_SELLERS); },
    async product(productId: string) {
      const found = DEMO_PRODUCTS.find((p) => p.id === productId);
      if (!found) throw fail('NOT_FOUND', 'Product not found.', 404);
      return structuredClone(found);
    },
    async placeOrder(body: ShopOrderRequest): Promise<ShopOrderPlaced> {
      const parsed = shopOrderRequestSchema.safeParse(body);
      if (!parsed.success) throw fail('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'The order could not be read.', 422);
      const request = parsed.data;
      const earlier = byKey.get(request.idempotencyKey);
      if (earlier) return orders.get(earlier)!.placed;
      if (request.paymentPreference === 'pickup' && request.fulfilment !== 'pickup') throw fail('VALIDATION_ERROR', 'Pay at pickup needs store pickup.', 422);
      if (new Set(request.items.map((i) => i.variantId)).size !== request.items.length) throw fail('VALIDATION_ERROR', 'Each item may appear only once.', 422);

      const gone = request.items.filter((i) => !variants.get(i.variantId)?.variant.sellable).map((i) => i.variantId);
      if (gone.length) throw fail('ITEM_UNAVAILABLE', 'Some items are no longer available in the shop. Remove them and try again.', 422, gone);
      const short = request.items.filter((i) => variants.get(i.variantId)!.variant.stock === 'out').map((i) => i.variantId);
      if (short.length) throw fail('STOCK_CONFLICT', 'Some items do not have enough stock left.', 409, short);

      // Same pricing as the server and the cart estimate: calculateLine per line, pickup and "free over" waive the fee.
      const items = request.items.map((i) => {
        const { product, variant } = variants.get(i.variantId)!;
        const line = estimateLine(variant.priceMinor, i.quantity, variant.taxMode, variant.taxRateBps);
        return { name: product.variants.length > 1 ? `${product.name} · ${variant.name}` : product.name, quantity: i.quantity, lineTotalMinor: line.totalMinor };
      });
      const itemsMinor = items.reduce((sum, i) => sum + i.lineTotalMinor, 0);
      const free = DEMO_CONFIG.freeDeliveryOverMinor;
      const deliveryFeeMinor = request.fulfilment === 'pickup' || (free !== null && itemsMinor >= free) ? 0 : DEMO_CONFIG.deliveryFeeMinor;
      const totalMinor = itemsMinor + deliveryFeeMinor;

      let code: string;
      do code = DEMO_CODE_PREFIX + randomText(8, CODE_ALPHABET); while (orders.has(code));
      const token = 'demo-' + randomText(24, CODE_ALPHABET.toLowerCase() + '0123456789');
      // No real payment instructions in the demo: upiUri is always null.
      const placed: ShopOrderPlaced = { code, statusToken: token, totalMinor, deliveryFeeMinor, paymentPreference: request.paymentPreference, upiUri: null };
      orders.set(code, { token, placed, status: { code, status: 'new', paymentState: 'awaiting', fulfilment: request.fulfilment, items, totalMinor, deliveryFeeMinor } });
      byKey.set(request.idempotencyKey, code);
      return placed;
    },
    async orderStatus(code: string, token: string) {
      const order = orders.get(code);
      if (!order || order.token !== token) throw fail('NOT_FOUND', 'Order not found.', 404);
      return structuredClone(order.status);
    },
  };

  /** Demo-only control behind the clearly labelled "Simulate shop confirming payment" button; it has no live counterpart. */
  const simulateConfirm = (code: string) => {
    const order = orders.get(code);
    if (order && order.status.status !== 'cancelled') order.status = { ...order.status, status: 'confirmed', paymentState: 'confirmed' };
  };
  return { api, simulateConfirm };
}

export type DemoShop = ReturnType<typeof createDemoShop>;
/** The demo shop used by the page: one per page load, so it starts empty. */
export const demoShop: DemoShop = createDemoShop();
export const demoShopApi: ShopApi = demoShop.api;

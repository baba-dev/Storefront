import {
  shopCategorySchema, shopConfigSchema, shopFacetsSchema, shopOrderPlacedSchema, shopOrderStatusSchema, shopProductSchema,
  type ShopCategory, type ShopConfig, type ShopFacets, type ShopOrderPlaced, type ShopOrderRequest, type ShopOrderStatus, type ShopProduct,
} from '@storefront/contracts';
import { StorefrontApiError } from '../lib/api';

/**
 * Public shop client. Unlike the merchant client (lib/api.ts) it never sends cookies or a CSRF token:
 * shoppers have no session, and the shop endpoints must work identically whether or not a merchant is signed in.
 */
export type { ShopCategory };

type RequestOptions = { method?: 'GET' | 'POST'; json?: unknown; headers?: Record<string, string>; signal?: AbortSignal };

async function request(path: string, options: RequestOptions = {}): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  if (options.json !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? 'GET', headers, credentials: 'omit',
      body: options.json === undefined ? undefined : JSON.stringify(options.json), signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Unable to reach the shop. Your connection may be offline.', 0);
  }
  const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload
      ? (payload as { error?: { code?: string; message?: string; details?: unknown } }).error : undefined;
    throw new StorefrontApiError(error?.code ?? 'HTTP_' + response.status, error?.message ?? 'Request failed (' + response.status + ')', response.status, error?.details);
  }
  return payload;
}

type Schema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };
function parse<T>(schema: Schema<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new StorefrontApiError('INVALID_RESPONSE', 'The shop sent a response we could not read.', 502);
  return result.data;
}
const dataOf = (payload: unknown): unknown => (payload && typeof payload === 'object' ? (payload as { data?: unknown }).data : undefined);

export type ProductSort = 'price_asc' | 'price_desc' | 'new';
export const PRODUCT_SORTS: readonly ProductSort[] = ['price_asc', 'price_desc', 'new'];
/** What a shopper has narrowed the catalogue to. Prices are minor units and compare with the price on the card. */
export type ProductFilters = { q?: string; category?: string; minPrice?: number; maxPrice?: number; inStock?: boolean; featured?: boolean };
export type ProductQuery = ProductFilters & { sort?: ProductSort; limit?: number; cursor?: string };

function filterQuery(f: ProductFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (f.q) query.set('q', f.q);
  if (f.category) query.set('category', f.category);
  if (f.minPrice !== undefined) query.set('minPrice', String(f.minPrice));
  if (f.maxPrice !== undefined) query.set('maxPrice', String(f.maxPrice));
  if (f.inStock) query.set('inStock', '1');
  if (f.featured) query.set('featured', '1');
  return query;
}
const withQuery = (path: string, query: URLSearchParams) => { const qs = query.toString(); return path + (qs ? '?' + qs : ''); };

/** The client surface the shop pages use. The live client and the demo adapter both implement exactly this. */
export interface ShopApi {
  config(signal?: AbortSignal): Promise<ShopConfig>;
  categories(signal?: AbortSignal): Promise<ShopCategory[]>;
  products(params?: ProductQuery, signal?: AbortSignal): Promise<{ products: ShopProduct[]; cursor: string | null }>;
  facets(filters?: ProductFilters, signal?: AbortSignal): Promise<ShopFacets>;
  /** Best first. Empty until the shop has sales to rank. */
  bestSellers(signal?: AbortSignal): Promise<ShopProduct[]>;
  product(id: string, signal?: AbortSignal): Promise<ShopProduct>;
  placeOrder(body: ShopOrderRequest, signal?: AbortSignal): Promise<ShopOrderPlaced>;
  orderStatus(code: string, token: string, signal?: AbortSignal): Promise<ShopOrderStatus>;
}

export const shopApi: ShopApi = {
  async config(signal?: AbortSignal): Promise<ShopConfig> {
    return parse(shopConfigSchema, dataOf(await request('/api/v1/shop/config', { signal })));
  },
  async categories(signal?: AbortSignal): Promise<ShopCategory[]> {
    return parse(shopCategorySchema.array(), dataOf(await request('/api/v1/shop/categories', { signal })));
  },
  async products(params: ProductQuery = {}, signal?: AbortSignal): Promise<{ products: ShopProduct[]; cursor: string | null }> {
    const query = filterQuery(params);
    if (params.sort) query.set('sort', params.sort);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.cursor) query.set('cursor', params.cursor);
    const payload = await request(withQuery('/api/v1/shop/products', query), { signal });
    const next = payload && typeof payload === 'object' ? (payload as { page?: { cursor?: unknown } }).page?.cursor : undefined;
    return { products: parse(shopProductSchema.array(), dataOf(payload)), cursor: typeof next === 'string' ? next : null };
  },
  async facets(filters: ProductFilters = {}, signal?: AbortSignal): Promise<ShopFacets> {
    return parse(shopFacetsSchema, dataOf(await request(withQuery('/api/v1/shop/facets', filterQuery(filters)), { signal })));
  },
  async bestSellers(signal?: AbortSignal): Promise<ShopProduct[]> {
    return parse(shopProductSchema.array(), dataOf(await request('/api/v1/shop/best-sellers', { signal })));
  },
  async product(id: string, signal?: AbortSignal): Promise<ShopProduct> {
    return parse(shopProductSchema, dataOf(await request('/api/v1/shop/products/' + encodeURIComponent(id), { signal })));
  },
  async placeOrder(body: ShopOrderRequest, signal?: AbortSignal): Promise<ShopOrderPlaced> {
    const payload = await request('/api/v1/shop/orders', { method: 'POST', json: body, headers: { 'Idempotency-Key': body.idempotencyKey }, signal });
    return parse(shopOrderPlacedSchema, dataOf(payload));
  },
  async orderStatus(code: string, token: string, signal?: AbortSignal): Promise<ShopOrderStatus> {
    const payload = await request('/api/v1/shop/orders/' + encodeURIComponent(code), { headers: { 'X-Order-Token': token }, signal });
    return parse(shopOrderStatusSchema, dataOf(payload));
  },
};

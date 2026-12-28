import type { ShopAddress, ShopFulfilment, ShopOrderStatusValue, ShopPaymentPreference, ShopPaymentState } from '@storefront/contracts';

/**
 * Orders placed in a demo shop, shared between the public demo shop and that outlet's merchant demo (two different page
 * entries). They live in localStorage so a second tab sees them, expire after 24 hours and never touch a server.
 * This module deliberately imports no register, api or shop code so both entries can load it cheaply.
 */
export type DemoShopSlug = 'toys' | 'grocers' | 'mall' | 'pharmacy' | 'electronics';
export const DEMO_SHOP_SLUGS: readonly DemoShopSlug[] = ['toys', 'grocers', 'mall', 'pharmacy', 'electronics'];
export const isDemoShopSlug = (s: string): s is DemoShopSlug => (DEMO_SHOP_SLUGS as readonly string[]).includes(s);

export type DemoShopOrderItem = {
  sku: string; name: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number;
  taxMode: 'inclusive' | 'exclusive'; taxRateBps: number; taxMinor: number; taxableMinor: number;
};

/** Timestamps are Unix milliseconds. Money is integer minor units. */
export type DemoShopOrder = {
  code: string; statusToken: string; idempotencyKey: string; slug: DemoShopSlug; createdAt: number; updatedAt: number;
  status: ShopOrderStatusValue; paymentState: ShopPaymentState; paymentPreference: ShopPaymentPreference; fulfilment: ShopFulfilment;
  customerName: string; customerPhone: string; customerEmail: string | null; address: ShopAddress | null;
  items: DemoShopOrderItem[]; subtotalMinor: number; deliveryFeeMinor: number; totalMinor: number;
  saleOrderId: string | null; cancelReason: string | null;
};

export const DEMO_ORDER_TTL_MS = 86_400_000;
export const DEMO_ORDER_CAP = 50;

const keyFor = (slug: DemoShopSlug) => `shop-demo-orders:v1:${slug}`;
/** Used only for an outlet whose storage is blocked, full or throws, so the shop still works within one page load. */
const memory = new Map<DemoShopSlug, DemoShopOrder[]>();
const degraded = new Set<DemoShopSlug>();
const listeners = new Map<DemoShopSlug, Set<() => void>>();

const looksLikeOrder = (o: unknown): o is DemoShopOrder => {
  if (!o || typeof o !== 'object') return false;
  const r = o as Record<string, unknown>;
  return typeof r.code === 'string' && typeof r.createdAt === 'number' && Array.isArray(r.items) && typeof r.slug === 'string';
};

function prune(orders: DemoShopOrder[]): DemoShopOrder[] {
  const cutoff = Date.now() - DEMO_ORDER_TTL_MS;
  return orders.filter((o) => o.createdAt > cutoff).sort((a, b) => b.createdAt - a.createdAt).slice(0, DEMO_ORDER_CAP);
}

function readAll(slug: DemoShopSlug): DemoShopOrder[] {
  try {
    const raw = localStorage.getItem(keyFor(slug));
    if (raw === null) return degraded.has(slug) ? prune(memory.get(slug) ?? []) : [];
    const parsed: unknown = JSON.parse(raw);
    return prune(Array.isArray(parsed) ? parsed.filter(looksLikeOrder) : []);
  } catch { return prune(memory.get(slug) ?? []); }
}

function writeAll(slug: DemoShopSlug, orders: DemoShopOrder[]): void {
  memory.set(slug, orders);
  try { localStorage.setItem(keyFor(slug), JSON.stringify(orders)); degraded.delete(slug); }
  catch { degraded.add(slug); /* blocked or full: memory still holds them for this page */ }
}

const notify = (slug: DemoShopSlug) => { listeners.get(slug)?.forEach((cb) => cb()); };

export const listDemoShopOrders = (slug: DemoShopSlug): DemoShopOrder[] => readAll(slug);
export const getDemoShopOrder = (slug: DemoShopSlug, code: string): DemoShopOrder | null => readAll(slug).find((o) => o.code === code) ?? null;

export function saveDemoShopOrder(order: DemoShopOrder): void {
  writeAll(order.slug, prune([order, ...readAll(order.slug).filter((o) => o.code !== order.code)]));
  notify(order.slug);
}

export function clearDemoShopOrders(slug?: DemoShopSlug): void {
  for (const s of slug ? [slug] : DEMO_SHOP_SLUGS) {
    memory.delete(s);
    degraded.delete(s);
    try { localStorage.removeItem(keyFor(s)); } catch { /* nothing stored that we can reach */ }
    notify(s);
  }
}

/** Fires for writes in this tab and for writes from another tab (the `storage` event). Returns the unsubscribe. */
export function subscribeDemoShopOrders(slug: DemoShopSlug, cb: () => void): () => void {
  const set = listeners.get(slug) ?? new Set<() => void>();
  set.add(cb);
  listeners.set(slug, set);
  const onStorage = (e: StorageEvent) => { if (e.key === keyFor(slug) || e.key === null) cb(); };
  window.addEventListener('storage', onStorage);
  return () => { set.delete(cb); window.removeEventListener('storage', onStorage); };
}

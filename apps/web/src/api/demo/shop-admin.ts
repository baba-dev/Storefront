import type { ShopOrderStatusValue, ShopSettings, ShopSettingsInput } from '@storefront/contracts';
import { StorefrontApiError } from '../../lib/api';
import { isDemoShopSlug, listDemoShopOrders, saveDemoShopOrder, type DemoShopOrder, type DemoShopSlug } from '../../lib/demo-shop-orders';
import type { AdminShopOrder, AdminShopOrderDetail, AdminShopOrderPage, ConfirmPaymentMethod } from '../../features/shop/shop-admin-types';
import type { shopAdminApi } from '../live';
import type { Order, OrderLine } from '../types';

/**
 * The merchant side of the demo shop: the same methods, rules and error codes as the live shop-order endpoints (see
 * apps/api/src/shop-order-admin.ts), run over the orders that the demo shop wrote to the shared browser store. Nothing here
 * touches a server. The register demo's own state is reached only through the host, so this file never imports the service.
 */
export type ShopAdminApi = typeof shopAdminApi;

/** What a reservation took from stock, so a cancel can give back exactly that and a sale can cost exactly that. */
export type ReservationRecord = { state: 'reserved' | 'released'; taken: Record<string, { quantity: number; unitCostMinor: number; costMinor: number }> };

export type DemoShopAdminHost = {
  /** The active demo outlet. Only the five shop outlets have a shop; anything else (the classic demo) has none. */
  outlet(): string;
  variantBySku(sku: string): { variantId: string; trackStock: boolean } | null;
  onHand(variantId: string): number;
  moveStock(
    variantId: string, delta: number, reason: 'shop_reserve' | 'shop_release', ref: string,
    cost?: { unitCostMinor: number; costDeltaMinor: number },
  ): { unitCostMinor: number; costDeltaMinor: number };
  costOf(variantId: string, quantity: number): number;
  addSale(order: Order, cogs: { total: number; items: Record<string, number> }): void;
  nextOrderNumber(): string;
  newId(): string;
  currency(): string;
  storeId(): string;
  /** Persisted with the register demo's state, so a reservation is taken once per order even after a reload of this tab. */
  reserved: Record<string, ReservationRecord>;
  idem: Record<string, { hash: string; orderId: string }>;
  audit(action: string, targetId: string, detail: unknown): void;
};

const fail = (status: number, code: string, message: string, details: unknown = []): never => { throw new StorefrontApiError(code, message, status, details); };

/** Same path the live server allows: only the next step, and pickup orders go packed -> ready -> completed. */
const FORWARD: Record<string, Partial<Record<'delivery' | 'pickup', ShopOrderStatusValue>>> = {
  new: { delivery: 'confirmed', pickup: 'confirmed' }, confirmed: { delivery: 'packed', pickup: 'packed' },
  packed: { delivery: 'shipped', pickup: 'ready' }, shipped: { delivery: 'completed' }, ready: { pickup: 'completed' },
};
const DEFAULT_LIMIT = 30, MAX_LIMIT = 100;

/** The same methods without the promise, so the register demo can run each one inside its own load-mutate-save step. */
export type DemoShopAdminCore = { [K in keyof ShopAdminApi]: (...args: Parameters<ShopAdminApi[K]>) => Awaited<ReturnType<ShopAdminApi[K]>> };

export function createDemoShopAdmin(host: DemoShopAdminHost): ShopAdminApi & { syncReservations(): void; core: DemoShopAdminCore } {
  const shopSlug = (): DemoShopSlug | null => { const s = host.outlet(); return isDemoShopSlug(s) ? s : null; };
  const orders = (): DemoShopOrder[] => { const slug = shopSlug(); return slug ? listDemoShopOrders(slug) : []; };
  const find = (code: string): DemoShopOrder => orders().find((o) => o.code === code) ?? fail(404, 'NOT_FOUND', 'Order not found.');

  const row = (o: DemoShopOrder): AdminShopOrder => ({
    id: o.code, code: o.code, status: o.status, paymentState: o.paymentState, paymentPreference: o.paymentPreference, fulfilment: o.fulfilment,
    customerName: o.customerName, customerPhone: o.customerPhone, customerEmail: o.customerEmail, address: o.address, currency: host.currency(),
    subtotalMinor: o.subtotalMinor, deliveryFeeMinor: o.deliveryFeeMinor, totalMinor: o.totalMinor, orderId: o.saleOrderId,
    createdAt: Math.floor(o.createdAt / 1000), updatedAt: Math.floor(o.updatedAt / 1000),
  });
  const detail = (o: DemoShopOrder): AdminShopOrderDetail => ({
    ...row(o),
    items: o.items.map((i, n) => ({
      id: `${o.code}:${n}`, variantId: host.variantBySku(i.sku)?.variantId ?? null, name: i.name, sku: i.sku || null,
      quantity: i.quantity, unitPriceMinor: i.unitPriceMinor, lineTotalMinor: i.lineTotalMinor,
    })),
  });
  const save = (o: DemoShopOrder, change: Partial<DemoShopOrder>): DemoShopOrder => {
    const next = { ...o, ...change, updatedAt: Math.max(Date.now(), o.updatedAt) };
    saveDemoShopOrder(next);
    return next;
  };

  /** Reserve for open orders not yet reserved; give back for cancelled orders that were. Idempotent, so it can run on every call. */
  function syncReservations(): void {
    for (const o of orders()) {
      const rec = host.reserved[o.code];
      if (!rec && o.status !== 'cancelled') {
        const taken: ReservationRecord['taken'] = {};
        for (const item of o.items) {
          const variant = host.variantBySku(item.sku);
          if (!variant?.trackStock) continue;
          const quantity = Math.min(item.quantity, Math.max(0, host.onHand(variant.variantId)));
          if (quantity <= 0) continue;
          const moved = host.moveStock(variant.variantId, -quantity, 'shop_reserve', o.code);
          const before = taken[variant.variantId];
          taken[variant.variantId] = { quantity: (before?.quantity ?? 0) + quantity, unitCostMinor: moved.unitCostMinor, costMinor: (before?.costMinor ?? 0) - moved.costDeltaMinor };
        }
        host.reserved[o.code] = { state: 'reserved', taken };
      } else if (rec?.state === 'reserved' && o.status === 'cancelled') {
        for (const [variantId, t] of Object.entries(rec.taken)) {
          host.moveStock(variantId, t.quantity, 'shop_release', o.code, { unitCostMinor: t.unitCostMinor, costDeltaMinor: t.costMinor });
        }
        rec.state = 'released';
      }
    }
  }

  const settings = (): ShopSettings => ({
    enabled: true, storeId: host.storeId(), deliveryFeeMinor: 4900, freeDeliveryOverMinor: 150000, pickupEnabled: true, codEnabled: true,
    upiId: 'demo@upi', upiPayee: 'Demo shop', heroTitle: '', heroTagline: '',
    contactText: 'This is a demonstration shop with made-up products. Nobody is behind this page, so nothing you do here will be read or answered.',
    policyText: 'Demo shop. Nothing on this site can be ordered, and no payment is ever needed.',
    lowStockThreshold: 5, updatedAt: null,
  });

  const core: DemoShopAdminCore = {
    getSettings() { return settings(); },
    saveSettings(_body: ShopSettingsInput) { return fail(403, 'DEMO_READ_ONLY', 'The demo shop settings cannot be changed.'); },
    listOrders(p = {}) {
      syncReservations();
      const all = orders().filter((o) => !p.status || o.status === p.status);
      const start = Math.max(0, Number.parseInt(p.cursor ?? '0', 10) || 0);
      const limit = Math.min(MAX_LIMIT, Math.max(1, p.limit ?? DEFAULT_LIMIT));
      return { data: all.slice(start, start + limit).map(row), page: { cursor: start + limit < all.length ? String(start + limit) : null } } satisfies AdminShopOrderPage;
    },
    getOrder(id) { syncReservations(); return detail(find(id)); },
    setStatus(id, status) {
      syncReservations();
      const o = find(id);
      if (FORWARD[o.status]?.[o.fulfilment] !== status) fail(409, 'INVALID_STATUS_TRANSITION', 'That status change is not allowed for this order.');
      const next = save(o, { status });
      host.audit('shop.order_status', o.code, { code: o.code, from: o.status, to: status });
      return detail(next);
    },
    cancel(id, reason) {
      syncReservations();
      const o = find(id);
      if (o.status === 'cancelled') return detail(o);
      if (o.paymentState !== 'awaiting' || o.saleOrderId) fail(409, 'ALREADY_PAID', 'Payment is already confirmed. Use the returns flow instead.');
      const next = save(o, { status: 'cancelled', cancelReason: reason });
      syncReservations();
      host.audit('shop.order_cancelled', o.code, { code: o.code, from: o.status, reason });
      return detail(next);
    },
    confirmPayment(id, body: { idempotencyKey: string; method: ConfirmPaymentMethod; reference?: string }) {
      const reference = body.reference || null;
      const idemKey = `shop-confirm:${body.idempotencyKey}`, hash = JSON.stringify({ id, method: body.method, reference });
      const prior = host.idem[idemKey];
      if (prior) {
        if (prior.hash !== hash) fail(409, 'DUPLICATE_IDEMPOTENCY_CONFLICT', 'The idempotency key was used for another request.');
        return detail(find(id));
      }
      syncReservations();
      const o = find(id);
      if (o.status === 'cancelled') fail(409, 'ORDER_CANCELLED', 'This order was cancelled. Payment cannot be confirmed.');
      if (o.paymentState !== 'awaiting' || o.saleOrderId) fail(409, 'ALREADY_PAID', 'Payment is already confirmed for this order.', o.saleOrderId ? [o.saleOrderId] : []);

      // The sale is built from what was fixed at placement, never from today's catalogue. A tracked line costs what its reservation took.
      const taken = host.reserved[o.code]?.taken ?? {};
      const cogsItems: Record<string, number> = {};
      const lines: OrderLine[] = o.items.map((i) => {
        const variant = host.variantBySku(i.sku);
        const variantId = variant?.variantId ?? `sku:${i.sku}`;
        const id = host.newId();
        cogsItems[id] = variant ? (variant.trackStock ? taken[variantId]?.costMinor ?? 0 : host.costOf(variantId, i.quantity)) : 0;
        return {
          id, variantId, name: i.name, sku: i.sku, quantity: i.quantity, unitPriceMinor: i.unitPriceMinor, discountMinor: 0,
          taxMinor: i.taxMinor, totalMinor: i.lineTotalMinor, taxMode: i.taxMode, taxableMinor: i.taxableMinor, returnedQuantity: 0,
        };
      });
      // As in the live sale, the delivery fee is a line without a product, so the lines add up to the total.
      if (o.deliveryFeeMinor > 0) {
        const id = host.newId();
        cogsItems[id] = 0;
        lines.push({
          id, variantId: '', name: 'Delivery', sku: '', quantity: 1, unitPriceMinor: o.deliveryFeeMinor, discountMinor: 0, taxMinor: 0,
          totalMinor: o.deliveryFeeMinor, taxMode: 'exclusive', taxableMinor: o.deliveryFeeMinor, returnedQuantity: 0,
        });
      }
      const number = host.nextOrderNumber();
      const sale: Order = {
        id: host.newId(), number, orderNumber: number, storeId: host.storeId(), createdAt: new Date().toISOString(), status: 'completed', currency: host.currency(),
        subtotalMinor: lines.reduce((n, l) => n + (l.taxMode === 'inclusive' ? l.totalMinor : l.taxableMinor ?? l.totalMinor), 0),
        discountMinor: 0, taxMinor: lines.reduce((n, l) => n + l.taxMinor, 0), roundingMinor: 0, totalMinor: o.totalMinor,
        customerId: null, customerName: o.customerName, customerTaxId: null, cashier: 'Online order', paymentMethods: [body.method], lines,
        payments: [{ id: host.newId(), method: body.method, amountMinor: o.totalMinor, changeMinor: 0, reference, confirmedBy: 'cashier' }],
      };
      host.addSale(sale, { total: Object.values(cogsItems).reduce((a, b) => a + b, 0), items: cogsItems });
      const next = save(o, { saleOrderId: sale.id, paymentState: 'confirmed', status: o.status === 'new' ? 'confirmed' : o.status });
      host.idem[idemKey] = { hash, orderId: sale.id };
      host.audit('shop.payment_confirmed', o.code, { code: o.code, orderId: sale.id, method: body.method, amountMinor: o.totalMinor });
      return detail(next);
    },
  };
  const api = Object.fromEntries(Object.entries(core).map(([name, fn]) => [name, async (...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args)])) as unknown as ShopAdminApi;
  return { ...api, syncReservations, core };
}

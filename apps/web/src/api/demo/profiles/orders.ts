import { fiscalYearCode, formatOrderNumber, quoteSale, type SaleVariant, type Tender } from '@storefront/domain';
import type { BundleDefinition, Customer, Order, OrderLine, Product, Register, SerialItem, Store, TenderMethod } from '../../types';
import type { Rng } from './rng';

export type BasketLine = { variantId: string; quantity: number; serialItemIds?: string[] };

export type GenerateOrdersOptions = {
  rng: Rng; now: Date; count: number; days: number;
  stores: Store[]; registers: Register[]; products: Product[]; customers: Customer[]; cashiers: string[]; orgCurrency: string;
  /** Weighted choice of tender methods; more than one method means a split payment. At most one `cash`. */
  tenderMix: [TenderMethod[], number][];
  basket: (rng: Rng, store: Store) => BasketLine[];
  /** Optional snapshots so receipts and returns show bundle components and serial/IMEI units. */
  bundles?: BundleDefinition[];
  serialItems?: SerialItem[];
  /** Share of orders (0..1) that are later fully or partly returned. Serial, bundle and weighted lines are never returned. */
  returnRate?: number;
};

const DAY = 86_400_000;

function saleCatalog(products: Product[]): Map<string, SaleVariant> {
  const map = new Map<string, SaleVariant>();
  for (const p of products) for (const v of p.variants) {
    map.set(v.id, {
      id: v.id, name: v.name === 'Default' ? p.name : `${p.name} — ${v.name}`, sku: v.sku, priceMinor: v.priceMinor, costMinor: v.costMinor ?? 0,
      taxRateBps: v.taxRateBps ?? 0, taxMode: v.taxMode ?? 'exclusive', available: 1_000_000, trackStock: false, currency: v.currency,
      priceBasisQuantity: v.priceBasisQuantity, quantityScale: v.quantityScale, quantityStep: v.quantityStep, unit: v.unit,
    });
  }
  return map;
}

/** Offset of `timeZone` from UTC at instant `t`, in ms. */
function tzOffsetMs(timeZone: string, t: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
  const n = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(t / 1000) * 1000;
}

/** Historic sales: weekend-heavy, 09:00-21:59 in the store's own timezone, never in the future. */
function pickTime(rng: Rng, now: Date, days: number, timeZone: string): number {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let offset = rng.int(0, days - 1);
  const weekend = (o: number) => [0, 6].includes(new Date(dayStart - o * DAY).getUTCDay());
  if (!weekend(offset) && rng.next() < 0.35) offset = rng.int(0, days - 1);
  const localAsUtc = dayStart - offset * DAY + rng.int(9, 21) * 3_600_000 + rng.int(0, 59) * 60_000 + rng.int(0, 59) * 1000;
  return Math.min(localAsUtc - tzOffsetMs(timeZone, localAsUtc), now.getTime());
}

export function generateOrders(o: GenerateOrdersOptions): Order[] {
  const { rng } = o;
  const catalog = saleCatalog(o.products);
  const drafts = Array.from({ length: o.count }, () => { const store = rng.pick(o.stores); return { t: pickTime(rng, o.now, o.days, store.timezone ?? 'UTC'), store }; })
    .sort((a, b) => a.t - b.t);
  const orders = drafts.map((d, i): Order => {
    const merged = new Map<string, BasketLine>();
    for (const l of o.basket(rng, d.store)) {
      const prior = merged.get(l.variantId);
      merged.set(l.variantId, prior ? { ...prior, quantity: prior.quantity + l.quantity, serialItemIds: [...(prior.serialItemIds ?? []), ...(l.serialItemIds ?? [])] } : { ...l });
    }
    const basket = [...merged.values()];
    const requests = basket.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
    // A generous cash tender yields the exact server total without guessing it.
    const total = quoteSale(requests, catalog, { method: 'cash', amountMinor: 1_000_000_000 }).totals.totalMinor;
    const methods = rng.weighted(o.tenderMix);
    let tenders: Tender[];
    if (methods.length > 1 && total >= methods.length) {
      const first = Math.min(total - 1, Math.max(1, Math.floor(total * (0.3 + rng.next() * 0.4))));
      tenders = [{ method: methods[0]!, amountMinor: first }, { method: methods[1]!, amountMinor: total - first }];
    } else tenders = [{ method: methods[0]!, amountMinor: total }];
    const quoted = quoteSale(requests, catalog, tenders);
    const lines: OrderLine[] = quoted.lines.map((l, idx) => {
      const serialIds = basket[idx]?.serialItemIds ?? [];
      const bundle = o.bundles?.find((b) => b.variantId === l.variantId);
      return {
        id: rng.id(), variantId: l.variantId, name: l.nameSnapshot, sku: l.skuSnapshot ?? '', quantity: l.quantity, unitPriceMinor: l.unitPriceMinor,
        discountMinor: l.discountMinor, taxMinor: l.taxMinor, totalMinor: l.totalMinor, taxMode: l.taxMode, taxableMinor: l.taxableMinor, returnedQuantity: 0,
        quantityScale: l.quantityScale, priceBasisQuantity: l.priceBasisQuantity, unit: l.unitSnapshot,
        ...(bundle ? { bundleComponents: bundle.components.map((c) => ({ ...c, quantityPerBundle: c.quantity, totalQuantity: c.quantity * l.quantity })) } : {}),
        ...(serialIds.length ? { serials: serialIds.map((sid) => {
          const s = o.serialItems?.find((x) => x.id === sid);
          return { id: sid, identifier: s?.identifier ?? sid, kind: s?.kind ?? 'serial', status: 'sold' as const, warrantyExpiresAt: s?.warrantyMonths ? new Date(d.t + s.warrantyMonths * 30 * DAY).toISOString() : null };
        }) } : {}),
      };
    });
    const customer = o.customers.length && rng.next() < 0.3 ? rng.pick(o.customers) : null;
    const number = formatOrderNumber(fiscalYearCode(Math.floor(d.t / 1000), 4, d.store.timezone ?? 'Asia/Kolkata'), d.store.code || d.store.name, i + 1);
    const order: Order = {
      id: rng.id(), number, orderNumber: number, storeId: d.store.id, registerSessionId: undefined,
      createdAt: new Date(d.t).toISOString(), status: 'completed', currency: o.orgCurrency,
      subtotalMinor: quoted.totals.subtotalMinor, discountMinor: quoted.totals.discountMinor, taxMinor: quoted.totals.taxMinor,
      roundingMinor: quoted.roundingMinor, totalMinor: quoted.totals.totalMinor,
      customerId: customer?.id ?? null, customerName: customer?.name ?? null, customerTaxId: null,
      cashier: rng.pick(o.cashiers), paymentMethods: quoted.appliedPayments.map((p) => p.method), lines,
      payments: quoted.appliedPayments.map((p) => ({ id: rng.id(), method: p.method, amountMinor: p.amountMinor, changeMinor: p.changeMinor, reference: p.reference, confirmedBy: 'cashier' as const })),
    };
    if (o.returnRate && rng.next() < o.returnRate) applyReturn(order, rng);
    return order;
  });
  return orders.reverse();
}

/** Marks an order as returned the way the demo service does: returnedQuantity on lines, status, and a negative refund payment. */
function applyReturn(order: Order, rng: Rng): void {
  const eligible = order.lines.filter((l) => !l.serials?.length && !l.bundleComponents?.length && (l.quantityScale ?? 1) === 1);
  if (!eligible.length) return;
  const everyLine = eligible.length === order.lines.length && rng.next() < 0.5;
  for (const l of everyLine ? eligible : [rng.pick(eligible)]) l.returnedQuantity = everyLine ? l.quantity : rng.int(1, l.quantity);
  const refund = order.lines.reduce((n, l) => n + Math.round(l.totalMinor * (l.returnedQuantity ?? 0) / l.quantity), 0);
  if (refund <= 0) { for (const l of order.lines) l.returnedQuantity = 0; return; }
  order.status = order.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity) ? 'returned' : 'partially_returned';
  order.payments.push({ id: rng.id(), method: order.payments[0]!.method, amountMinor: -refund, confirmedBy: 'cashier' });
}

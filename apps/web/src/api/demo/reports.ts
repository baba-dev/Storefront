/**
 * Demo-mode versions of the new reports. They read only the in-browser demo data (never the network) and mirror the
 * rules the server applies: refunds netted out, cost of goods, tax by effective rate, stock health buckets.
 */
import { calculateMarginBps } from '@storefront/domain';
import type {
  CashUpReport, CategoryReportRow, CustomerReport, Customer, InventoryItem, Order, Product, RegisterSession, ReportSchedule, SavedView, StockHealth,
  StockHealthRow, StockHealthStatus, Store, TaxReport, ViewFilters, ViewScope, Variant, Category,
} from '../types';

export type DemoReportCtx = {
  orders: Order[]; customers: Customer[]; categories: Category[]; stores: Store[]; sessions: RegisterSession[]; inventory: InventoryItem[];
  findVariant: (id: string) => { p: Product; v: Variant } | undefined;
  costOf: (order: Order, lineId: string, variantId: string, quantity: number) => number;
  dayStart: (d: string) => number;
};

const SOLD = new Set(['completed', 'partially_returned', 'returned']);
const within = (ctx: DemoReportCtx, p: { storeId?: string; from: string; to: string }) => {
  const a = ctx.dayStart(p.from), b = ctx.dayStart(p.to) + 86_400_000;
  return ctx.orders.filter((o) => SOLD.has(o.status) && (!p.storeId || o.storeId === p.storeId) && new Date(o.createdAt).getTime() >= a && new Date(o.createdAt).getTime() < b);
};
const refundedOf = (l: Order['lines'][number]) => l.quantity ? Math.round(l.totalMinor * (l.returnedQuantity ?? 0) / l.quantity) : 0;
const refundedTaxOf = (l: Order['lines'][number]) => l.quantity ? Math.round(l.taxMinor * (l.returnedQuantity ?? 0) / l.quantity) : 0;

export function categories(ctx: DemoReportCtx, p: { storeId?: string; from: string; to: string }): CategoryReportRow[] {
  const map = new Map<string, Omit<CategoryReportRow, 'marginBps' | 'shareBps' | 'grossProfitMinor'> & { orders: Set<string>; variants: Set<string>; taxMinor: number; refundedTaxMinor: number }>();
  for (const o of within(ctx, p)) for (const l of o.lines) {
    const found = ctx.findVariant(l.variantId);
    const cat = ctx.categories.find((c) => c.id === found?.p.categoryId);
    const key = cat?.id ?? '__none';
    const cur = map.get(key) ?? { categoryId: cat?.id ?? null, categoryName: cat?.name ?? 'Uncategorized', orderCount: 0, productCount: 0, units: 0, grossSalesMinor: 0, refundedMinor: 0, discountMinor: 0, netRevenueExclTaxMinor: 0, cogsMinor: 0, orders: new Set<string>(), variants: new Set<string>(), taxMinor: 0, refundedTaxMinor: 0 };
    cur.orders.add(o.id); cur.variants.add(l.variantId);
    cur.units += l.quantity - (l.returnedQuantity ?? 0);
    cur.grossSalesMinor += l.totalMinor; cur.discountMinor += l.discountMinor;
    cur.refundedMinor += refundedOf(l); cur.taxMinor += l.taxMinor; cur.refundedTaxMinor += refundedTaxOf(l);
    const cost = ctx.costOf(o, l.id, l.variantId, l.quantity);
    cur.cogsMinor += cost - Math.round(cost * (l.returnedQuantity ?? 0) / Math.max(1, l.quantity));
    map.set(key, cur);
  }
  const rows = [...map.values()].map((r) => {
    const net = (r.grossSalesMinor - r.taxMinor) - (r.refundedMinor - r.refundedTaxMinor);
    return { categoryId: r.categoryId, categoryName: r.categoryName, orderCount: r.orders.size, productCount: r.variants.size, units: r.units, grossSalesMinor: r.grossSalesMinor, refundedMinor: r.refundedMinor, discountMinor: r.discountMinor, netRevenueExclTaxMinor: net, cogsMinor: r.cogsMinor, grossProfitMinor: net - r.cogsMinor, marginBps: calculateMarginBps(net, r.cogsMinor), shareBps: 0 };
  }).sort((a, b) => b.grossSalesMinor - a.grossSalesMinor);
  const total = rows.reduce((a, r) => a + r.netRevenueExclTaxMinor, 0);
  return rows.map((r) => ({ ...r, shareBps: total > 0 ? Math.round(r.netRevenueExclTaxMinor * 10000 / total) : 0 }));
}

export function customers(ctx: DemoReportCtx, p: { storeId?: string; from: string; to: string }): CustomerReport {
  const inRange = within(ctx, p);
  const firstEver = new Map<string, string>();
  for (const o of ctx.orders) if (o.customerId && SOLD.has(o.status)) { const f = firstEver.get(o.customerId); if (!f || o.createdAt < f) firstEver.set(o.customerId, o.createdAt); }
  const map = new Map<string, { gross: number; refunded: number; count: number; last: string }>();
  let walk = { orderCount: 0, grossSalesMinor: 0 };
  for (const o of inRange) {
    if (!o.customerId) { walk = { orderCount: walk.orderCount + 1, grossSalesMinor: walk.grossSalesMinor + o.totalMinor }; continue; }
    const cur = map.get(o.customerId) ?? { gross: 0, refunded: 0, count: 0, last: o.createdAt };
    cur.gross += o.totalMinor; cur.count += 1; cur.refunded += o.lines.reduce((a, l) => a + refundedOf(l), 0);
    if (o.createdAt > cur.last) cur.last = o.createdAt;
    map.set(o.customerId, cur);
  }
  const rows = [...map.entries()].map(([id, r]) => {
    const c = ctx.customers.find((x) => x.id === id);
    const first = firstEver.get(id) ?? r.last;
    return { customerId: id, name: c?.name ?? 'Customer', email: c?.email ?? null, phone: c?.phone ?? null, orderCount: r.count, grossSalesMinor: r.gross, refundedMinor: r.refunded, netSalesMinor: r.gross - r.refunded, averageOrderMinor: Math.round(r.gross / Math.max(1, r.count)), firstOrderAt: first, lastOrderAt: r.last, isNew: first >= new Date(ctx.dayStart(p.from)).toISOString() };
  }).sort((a, b) => b.grossSalesMinor - a.grossSalesMinor);
  return { identifiedCustomers: rows.length, newCustomers: rows.filter((r) => r.isNew).length, walkIn: walk, rows };
}

export function taxes(ctx: DemoReportCtx, p: { storeId?: string; from: string; to: string }): TaxReport {
  const map = new Map<string, { rateBps: number; taxMode: string; orders: Set<string>; taxable: number; tax: number; gross: number; refundedTax: number; refundedTaxable: number }>();
  for (const o of within(ctx, p)) for (const l of o.lines) {
    const taxable = l.taxableMinor ?? l.totalMinor - l.taxMinor;
    const rateBps = taxable > 0 ? Math.round(l.taxMinor * 10000 / taxable) : 0;
    const mode = l.taxMode ?? 'exclusive';
    const key = `${rateBps}:${mode}`;
    const cur = map.get(key) ?? { rateBps, taxMode: mode, orders: new Set<string>(), taxable: 0, tax: 0, gross: 0, refundedTax: 0, refundedTaxable: 0 };
    cur.orders.add(o.id); cur.taxable += taxable; cur.tax += l.taxMinor; cur.gross += l.totalMinor;
    cur.refundedTax += refundedTaxOf(l); cur.refundedTaxable += refundedOf(l) - refundedTaxOf(l);
    map.set(key, cur);
  }
  const rows = [...map.values()].sort((a, b) => b.rateBps - a.rateBps).map((r) => ({
    rateBps: r.rateBps, taxMode: r.taxMode, orderCount: r.orders.size, taxableMinor: r.taxable, taxMinor: r.tax, grossMinor: r.gross,
    refundedTaxMinor: r.refundedTax, netTaxMinor: r.tax - r.refundedTax, netTaxableMinor: r.taxable - r.refundedTaxable,
  }));
  return { totalTaxMinor: rows.reduce((a, r) => a + r.taxMinor, 0), totalRefundedTaxMinor: rows.reduce((a, r) => a + r.refundedTaxMinor, 0), totalNetTaxMinor: rows.reduce((a, r) => a + r.netTaxMinor, 0), rows };
}

export function cashUp(ctx: DemoReportCtx, p: { storeId?: string; from: string; to: string }): CashUpReport {
  const a = ctx.dayStart(p.from), b = ctx.dayStart(p.to) + 86_400_000;
  const sessions = ctx.sessions
    .filter((s) => (!p.storeId || s.storeId === p.storeId) && (s.closedAt ? new Date(s.closedAt).getTime() >= a && new Date(s.closedAt).getTime() < b : new Date(s.openedAt).getTime() < b))
    .map((s) => {
      const mine = ctx.orders.filter((o) => o.registerSessionId === s.id && SOLD.has(o.status));
      return {
        id: s.id, registerName: s.registerName ?? 'Register', storeName: s.storeName ?? 'Store', openedByEmail: s.openedByEmail ?? null, closedByEmail: s.closedAt ? s.openedByEmail ?? null : null,
        openedAt: s.openedAt, closedAt: s.closedAt ?? null, openingCashMinor: s.openingCashMinor, countedCashMinor: s.countedCashMinor ?? null,
        expectedCashMinor: s.expectedCashMinor ?? null, varianceMinor: s.varianceMinor ?? null, notes: s.closeNotes ?? null,
        orderCount: mine.length, salesMinor: mine.reduce((x, o) => x + o.totalMinor, 0), status: s.closedAt ? 'closed' as const : 'open' as const,
      };
    })
    .sort((x, y) => (y.closedAt ?? y.openedAt).localeCompare(x.closedAt ?? x.openedAt));
  const closed = sessions.filter((s) => s.status === 'closed' && s.varianceMinor !== null);
  return {
    sessionCount: closed.length, openCount: sessions.filter((s) => s.status === 'open').length, exactCount: closed.filter((s) => s.varianceMinor === 0).length,
    netVarianceMinor: closed.reduce((x, s) => x + (s.varianceMinor ?? 0), 0), shortMinor: closed.reduce((x, s) => x + Math.min(0, s.varianceMinor ?? 0), 0), overMinor: closed.reduce((x, s) => x + Math.max(0, s.varianceMinor ?? 0), 0),
    sessions,
  };
}

export function stockHealth(ctx: DemoReportCtx, p: { storeId?: string; days?: number }): StockHealth {
  const days = Math.min(Math.max(p.days ?? 30, 7), 365);
  const since = Date.now() - days * 86_400_000;
  const sold = new Map<string, number>();
  for (const o of ctx.orders) if (SOLD.has(o.status) && new Date(o.createdAt).getTime() >= since) for (const l of o.lines) sold.set(`${o.storeId}:${l.variantId}`, (sold.get(`${o.storeId}:${l.variantId}`) ?? 0) + l.quantity);
  const empty = () => ({ items: 0, units: 0, costMinor: 0 });
  const buckets: Record<StockHealthStatus, ReturnType<typeof empty>> = { out: empty(), low: empty(), dead: empty(), healthy: empty() };
  const rows: StockHealthRow[] = [];
  for (const i of ctx.inventory) {
    if (p.storeId && i.storeId !== p.storeId) continue;
    const found = ctx.findVariant(i.variantId);
    if (!found || !found.v.trackStock || !found.p.active) continue;
    const soldUnits = sold.get(`${i.storeId}:${i.variantId}`) ?? 0;
    const threshold = i.lowStockThreshold ?? 5;
    const status: StockHealthStatus = i.onHand <= 0 ? 'out' : i.onHand <= threshold ? 'low' : soldUnits === 0 ? 'dead' : 'healthy';
    const costMinor = i.totalCostMinor ?? Math.max(0, i.onHand) * (found.v.costMinor ?? Math.round(found.v.priceMinor * 0.55));
    const b = buckets[status]; b.items += 1; b.units += Math.max(0, i.onHand); b.costMinor += i.onHand > 0 ? costMinor : 0;
    if (status !== 'healthy') rows.push({
      status, storeId: i.storeId, storeName: ctx.stores.find((s) => s.id === i.storeId)?.name ?? 'Store', variantId: i.variantId, productName: found.p.name, variantName: found.v.name,
      sku: found.v.sku ?? null, categoryName: ctx.categories.find((c) => c.id === found.p.categoryId)?.name ?? 'Uncategorized', onHand: i.onHand, threshold, costMinor, priceMinor: found.v.priceMinor, soldUnits,
      daysOfCover: i.onHand > 0 && soldUnits > 0 ? Math.round((i.onHand / soldUnits) * days) : null,
    });
  }
  const order: Record<StockHealthStatus, number> = { out: 0, low: 1, dead: 2, healthy: 3 };
  rows.sort((x, y) => order[x.status] - order[y.status] || y.costMinor - x.costMinor);
  return { days, ...buckets, rows: rows.slice(0, 300) };
}

/* Saved views and schedules live in memory for the demo session, like everything else in demo mode. */
export type DemoExtras = { views: SavedView[]; schedules: ReportSchedule[] };
export const demoSaveView = (extras: DemoExtras, body: { scope: ViewScope; name: string; filters: ViewFilters }): SavedView => {
  const existing = extras.views.find((v) => v.scope === body.scope && v.name.toLowerCase() === body.name.toLowerCase());
  if (existing) { existing.filters = body.filters; return existing; }
  const view: SavedView = { id: crypto.randomUUID(), scope: body.scope, name: body.name, filters: body.filters, createdAt: Math.floor(Date.now() / 1000) };
  extras.views.push(view);
  return view;
};

/**
 * A month of believable sample sales for the demo store, so reports, filters and exports have something to show.
 * Deterministic (fixed seed), relative to today, and clearly sample data: the whole demo is labelled as such.
 */
import type { Customer, Order, OrderLine, Payment, Product, RegisterSession, TenderMethod } from '../types';
import { DEMO_IDS } from './seed';

const mulberry = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
/** Cost of goods as a share of the price, by category name, so margins differ in a realistic way. */
const COST_SHARE: Record<string, number> = { Electronics: 0.74, Accessories: 0.42, Lifestyle: 0.55, Home: 0.5 };
/** Items that never sell in the sample month, so the "not selling" stock view has something real to show. */
const NEVER_SOLD = new Set(['Desk lamp', 'Scented candle']);

export type SeededHistory = { orders: Order[]; sessions: RegisterSession[]; orderCogs: Record<string, { total: number; items: Record<string, number> }>; seq: number };

export function seedHistory(products: Product[], customers: Customer[], categoryNames: Map<string, string>, days = 30, now = new Date()): SeededHistory {
  const rand = mulberry(20261226);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const variants = products.filter((p) => !NEVER_SOLD.has(p.name)).flatMap((p) => p.variants.map((v) => ({ p, v })));
  // Cheaper things sell more often.
  const weighted = variants.flatMap((x) => Array.from({ length: Math.max(1, Math.round(400000 / x.v.priceMinor)) }, () => x));
  const orders: Order[] = [];
  const sessions: RegisterSession[] = [];
  const orderCogs: SeededHistory['orderCogs'] = {};
  let n = 0;
  for (let back = days; back >= 1; back -= 1) {
    const day = new Date(now); day.setDate(day.getDate() - back); day.setHours(0, 0, 0, 0);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const growth = 1 + (days - back) / (days * 2.5);
    const count = Math.round((weekend ? 11 : 6) * growth + rand() * 4);
    const sessionId = crypto.randomUUID();
    const opening = 500_00;
    let cash = 0;
    const dayOrders: Order[] = [];
    for (let i = 0; i < count; i += 1) {
      const at = new Date(day); at.setHours(10 + Math.floor((i / count) * 10), Math.floor(rand() * 60), Math.floor(rand() * 60));
      const lineCount = rand() < 0.62 ? 1 : rand() < 0.8 ? 2 : 3;
      const lines: OrderLine[] = []; const items: Record<string, number> = {}; let cost = 0;
      for (let k = 0; k < lineCount; k += 1) {
        const { p, v } = pick(weighted);
        if (lines.some((l) => l.variantId === v.id)) continue;
        const qty = rand() < 0.8 ? 1 : 2;
        const discount = rand() < 0.12 ? Math.round(v.priceMinor * qty * (rand() < 0.5 ? 0.05 : 0.1)) : 0;
        const taxable = v.priceMinor * qty - discount;
        const tax = Math.round((taxable * (v.taxRateBps ?? 0)) / 10000);
        const lineId = crypto.randomUUID();
        const c = Math.round(v.priceMinor * (COST_SHARE[categoryNames.get(p.categoryId ?? '') ?? ''] ?? 0.55)) * qty;
        items[lineId] = c; cost += c;
        lines.push({ id: lineId, variantId: v.id, name: p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name, sku: v.sku, quantity: qty, unitPriceMinor: v.priceMinor, discountMinor: discount, taxMinor: tax, totalMinor: taxable + tax, taxMode: 'exclusive', taxableMinor: taxable, returnedQuantity: 0 });
      }
      if (!lines.length) continue;
      const subtotal = lines.reduce((a, l) => a + l.unitPriceMinor * l.quantity, 0), discountMinor = lines.reduce((a, l) => a + l.discountMinor, 0), taxMinor = lines.reduce((a, l) => a + l.taxMinor, 0), total = lines.reduce((a, l) => a + l.totalMinor, 0);
      const r = rand();
      const method: TenderMethod = r < 0.4 ? 'cash' : r < 0.75 ? 'external_card' : 'manual_upi';
      const payments: Payment[] = [{ id: crypto.randomUUID(), method, amountMinor: total, ...(method === 'cash' ? {} : { reference: `${method === 'manual_upi' ? 'UPI' : 'CARD'}-${1000 + n}`, confirmedBy: 'cashier' as const }) }];
      if (method === 'cash') cash += total;
      n += 1;
      const customer = rand() < 0.45 ? pick(customers) : null;
      const order: Order = { id: crypto.randomUUID(), number: `DEMO-${String(1000 + n)}`, orderNumber: `DEMO-${String(1000 + n)}`, storeId: DEMO_IDS.storeMain, registerSessionId: sessionId, createdAt: at.toISOString(), status: 'completed', currency: 'INR', subtotalMinor: subtotal, discountMinor, taxMinor, roundingMinor: 0, totalMinor: total, customerId: customer?.id ?? null, customerName: customer?.name ?? null, cashier: 'Demo user', paymentMethods: [method], lines, payments };
      // About one sale in twenty has one item brought back.
      if (rand() < 0.05) {
        const l = order.lines[0]!; l.returnedQuantity = 1;
        const refund = Math.round(l.totalMinor / l.quantity);
        order.payments.push({ id: crypto.randomUUID(), method, amountMinor: -refund, confirmedBy: 'cashier' });
        order.status = order.lines.every((x) => (x.returnedQuantity ?? 0) >= x.quantity) ? 'returned' : 'partially_returned';
        if (method === 'cash') cash -= refund;
        cost -= Math.round((items[l.id] ?? 0) / l.quantity);
        items[l.id] = (items[l.id] ?? 0) - Math.round((items[l.id] ?? 0) / l.quantity);
      }
      orderCogs[order.id] = { total: cost, items };
      dayOrders.push(order);
    }
    orders.push(...dayOrders.reverse());
    const expected = opening + cash;
    const variance = [0, 0, 0, 0, -50_00, 20_00, 0, -10_00][Math.floor(rand() * 8)]!;
    const closed = new Date(day); closed.setHours(21, 5);
    sessions.push({
      id: sessionId, registerId: DEMO_IDS.regMain, registerName: 'Front counter', storeId: DEMO_IDS.storeMain, storeName: 'Indiranagar Flagship', openedByEmail: 'owner@demo.invalid',
      openedAt: new Date(new Date(day).setHours(9, 50)).toISOString(), closedAt: closed.toISOString(), openingCashMinor: opening,
      expectedCashMinor: expected, countedCashMinor: expected + variance, varianceMinor: variance, closeNotes: variance < 0 ? 'Short at close; rechecked the float.' : null,
    });
  }
  return { orders: orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), sessions, orderCogs, seq: 1000 + n };
}

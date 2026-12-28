import { Hono } from 'hono';
import * as z from 'zod';
import { calculateMarginBps } from '@storefront/domain';
import type { ApiContext, AppEnv, Bindings } from './types';
import { apiId, asData, fail, jsonBody, now, pageLimit, parseBody, principal, requirePermission, sqlError } from './types';
import { requireVerifiedEmail } from './email';
import { dueWindow, tzOffsetSeconds } from './report-window';

/** Order states that count as a sale. Returned and partly returned orders stay in; refunds are netted separately. */
const SOLD = `('completed','partially_returned','returned')`;

const reports = new Hono<AppEnv>();

function parseRange(c: ApiContext): { from: number; to: number } {
  const from = Number(c.req.query('from') ?? 0), to = Number(c.req.query('to') ?? now() + 1);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) fail('VALIDATION_ERROR', 'Invalid date range.', 422);
  return { from, to };
}

/** Confirms the store belongs to the caller's organization and returns its UTC offset. An empty id means all stores. */
async function storeScope(c: ApiContext, organizationId: string): Promise<{ storeId: string; offsetSec: number }> {
  const storeId = c.req.query('storeId') ?? '';
  if (!storeId) return { storeId: '', offsetSec: 0 };
  const st = await c.env.DB.prepare('SELECT timezone FROM stores WHERE id=? AND organization_id=?').bind(storeId, organizationId).first<{ timezone: string }>();
  if (!st) fail('NOT_FOUND', 'Store not found.', 404);
  return { storeId, offsetSec: tzOffsetSeconds(st!.timezone) };
}

/** Headline figures for a period. Shared by GET /reports/summary and the emailed digest so the two can never disagree. */
export async function buildSummary(db: D1Database, organizationId: string, storeId: string, from: number, to: number, offsetSec: number) {
  const [row, refunds, refundedTaxes, shrinkageRow, tenderRows, dayRows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS orderCount,COALESCE(SUM(total_minor),0) AS grossSalesMinor,
     COALESCE(SUM(tax_minor),0) AS taxMinor,COALESCE(SUM(cost_total_minor),0) AS grossCogsMinor,
     COALESCE(SUM(discount_minor),0) AS discountMinor
     FROM orders WHERE organization_id=? AND status IN ${SOLD} AND created_at>=? AND created_at<?
     AND (?='' OR store_id=?)`).bind(organizationId, from, to, storeId, storeId).first<{
      orderCount: number; grossSalesMinor: number; taxMinor: number; grossCogsMinor: number; discountMinor: number;
    }>(),
    db.prepare(`SELECT COALESCE(SUM(rf.amount_minor),0) AS refundedMinor,
     COALESCE(SUM(rf.cogs_reversed_minor),0) AS restockedCogsMinor, COUNT(*) AS refundCount
     FROM refunds rf JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
     AND (?='' OR o.store_id=?)`).bind(organizationId, from, to, storeId, storeId).first<{ refundedMinor: number; restockedCogsMinor: number; refundCount: number }>(),
    db.prepare(`SELECT COALESCE(SUM(ri.tax_minor),0) AS value
     FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
     AND (?='' OR o.store_id=?)`).bind(organizationId, from, to, storeId, storeId).first<{ value: number }>(),
    db.prepare(`SELECT COALESCE(SUM(-cost_delta_minor),0) AS shrinkageMinor
     FROM stock_movements
     WHERE organization_id=? AND reason IN ('damaged','lost','stocktake','correction','revaluation')
     AND created_at>=? AND created_at<? AND (?='' OR store_id=?)`).bind(organizationId, from, to, storeId, storeId).first<{ shrinkageMinor: number }>(),
    db.prepare(`SELECT pay.method,COUNT(*) AS count,COALESCE(SUM(pay.amount_minor),0) AS amountMinor
     FROM order_payments pay JOIN orders o ON o.id=pay.order_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<?
     AND (?='' OR o.store_id=?) GROUP BY pay.method`).bind(organizationId, from, to, storeId, storeId).all<{
      method: string; count: number; amountMinor: number;
    }>(),
    db.prepare(`SELECT date(o.created_at + ?, 'unixepoch') AS date,
     COUNT(*) AS orderCount,
     COALESCE(SUM(o.total_minor),0) AS amountMinor,
     COALESCE(SUM(o.cost_total_minor),0) AS cogsMinor
     FROM orders o WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<?
     AND (?='' OR o.store_id=?) GROUP BY date ORDER BY date ASC LIMIT 400`).bind(offsetSec, organizationId, from, to, storeId, storeId).all<{
      date: string; orderCount: number; amountMinor: number; cogsMinor: number;
    }>(),
  ]);
  const refundedTaxMinor = Number(refundedTaxes?.value ?? 0);
  const grossSalesMinor = Number(row?.grossSalesMinor ?? 0);
  const taxMinor = Number(row?.taxMinor ?? 0);
  const refundedMinor = Number(refunds?.refundedMinor ?? 0);
  const netSalesMinor = grossSalesMinor - refundedMinor;
  const netTaxMinor = taxMinor - refundedTaxMinor;
  const netRevenueExclTaxMinor = netSalesMinor - netTaxMinor;
  const grossCogsMinor = Number(row?.grossCogsMinor ?? 0);
  const restockedCogsMinor = Number(refunds?.restockedCogsMinor ?? 0);
  const netCogsMinor = Math.max(0, grossCogsMinor - restockedCogsMinor);
  const grossProfitMinor = netRevenueExclTaxMinor - netCogsMinor;
  return {
    orderCount: Number(row?.orderCount ?? 0),
    grossSalesMinor,
    taxMinor,
    discountMinor: Number(row?.discountMinor ?? 0),
    refundedMinor,
    refundCount: Number(refunds?.refundCount ?? 0),
    refundedTaxMinor,
    netTaxMinor,
    netSalesMinor,
    netRevenueExclTaxMinor,
    grossCogsMinor,
    restockedCogsMinor,
    netCogsMinor,
    cogsMinor: netCogsMinor,
    grossProfitMinor,
    grossMarginMinor: grossProfitMinor,
    grossMarginBps: calculateMarginBps(netRevenueExclTaxMinor, netCogsMinor),
    shrinkageMinor: Number(shrinkageRow?.shrinkageMinor ?? 0),
    byTender: tenderRows.results.map(t => ({ method: t.method, count: Number(t.count), amountMinor: Number(t.amountMinor) })),
    byDay: dayRows.results.map(d => ({ date: d.date, orderCount: Number(d.orderCount), amountMinor: Number(d.amountMinor), cogsMinor: Number(d.cogsMinor) })),
  };
}

reports.get('/reports/summary', async c => {
  const p = requirePermission(c,'reports:read');
  const { from, to } = parseRange(c);
  const { storeId, offsetSec } = await storeScope(c, p.organizationId);
  return c.json(asData(await buildSummary(c.env.DB, p.organizationId, storeId, from, to, offsetSec)));
});

/** Net-of-refund product maths shared by the category report: revenue excl. tax, cost of goods, profit. */
reports.get('/reports/categories', async c => {
  const p = requirePermission(c,'reports:read');
  const { from, to } = parseRange(c);
  const { storeId } = await storeScope(c, p.organizationId);
  const [sold, refunded] = await Promise.all([
    c.env.DB.prepare(`SELECT p.category_id AS categoryId,COALESCE(ca.name,'Uncategorized') AS categoryName,
     COUNT(DISTINCT o.id) AS orderCount,COUNT(DISTINCT oi.variant_id) AS productCount,
     COALESCE(SUM(oi.quantity),0) AS units,COALESCE(SUM(oi.total_minor),0) AS grossSalesMinor,
     COALESCE(SUM(oi.tax_minor),0) AS taxMinor,COALESCE(SUM(oi.discount_minor),0) AS discountMinor,
     COALESCE(SUM(oi.cogs_total_minor),0) AS grossCogsMinor
     FROM order_items oi JOIN orders o ON o.id=oi.order_id
     LEFT JOIN variants v ON v.id=oi.variant_id AND v.organization_id=o.organization_id
     LEFT JOIN products p ON p.id=v.product_id AND p.organization_id=o.organization_id
     LEFT JOIN categories ca ON ca.id=p.category_id AND ca.organization_id=o.organization_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY p.category_id,ca.name ORDER BY grossSalesMinor DESC LIMIT 200`).bind(p.organizationId, from, to, storeId, storeId).all<{
      categoryId: string | null; categoryName: string; orderCount: number; productCount: number; units: number;
      grossSalesMinor: number; taxMinor: number; discountMinor: number; grossCogsMinor: number;
    }>(),
    c.env.DB.prepare(`SELECT p.category_id AS categoryId,
     COALESCE(SUM(ri.amount_minor),0) AS refundedMinor,COALESCE(SUM(ri.tax_minor),0) AS refundedTaxMinor,
     COALESCE(SUM(CASE WHEN ri.restock=1 THEN ri.cogs_minor ELSE 0 END),0) AS restockedCogsMinor,
     COALESCE(SUM(ri.quantity),0) AS refundedUnits
     FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id JOIN orders o ON o.id=rf.order_id
     JOIN order_items oi ON oi.id=ri.order_item_id
     LEFT JOIN variants v ON v.id=oi.variant_id AND v.organization_id=o.organization_id
     LEFT JOIN products p ON p.id=v.product_id AND p.organization_id=o.organization_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY p.category_id`).bind(p.organizationId, from, to, storeId, storeId).all<{
      categoryId: string | null; refundedMinor: number; refundedTaxMinor: number; restockedCogsMinor: number; refundedUnits: number;
    }>(),
  ]);
  const refMap = new Map(refunded.results.map(r => [r.categoryId ?? '', r]));
  const rows = sold.results.map(r => {
    const ref = refMap.get(r.categoryId ?? '');
    const grossSalesMinor = Number(r.grossSalesMinor), refundedMinor = Number(ref?.refundedMinor ?? 0);
    const netRevenueExclTaxMinor = (grossSalesMinor - Number(r.taxMinor)) - (refundedMinor - Number(ref?.refundedTaxMinor ?? 0));
    const cogsMinor = Math.max(0, Number(r.grossCogsMinor) - Number(ref?.restockedCogsMinor ?? 0));
    return {
      categoryId: r.categoryId, categoryName: r.categoryName,
      orderCount: Number(r.orderCount), productCount: Number(r.productCount),
      units: Number(r.units) - Number(ref?.refundedUnits ?? 0),
      grossSalesMinor, refundedMinor, discountMinor: Number(r.discountMinor),
      netRevenueExclTaxMinor, cogsMinor,
      grossProfitMinor: netRevenueExclTaxMinor - cogsMinor,
      marginBps: calculateMarginBps(netRevenueExclTaxMinor, cogsMinor),
    };
  });
  const totalNet = rows.reduce((a, r) => a + r.netRevenueExclTaxMinor, 0);
  return c.json(asData(rows.map(r => ({ ...r, shareBps: totalNet > 0 ? Math.round(r.netRevenueExclTaxMinor * 10000 / totalNet) : 0 }))));
});

reports.get('/reports/customers', async c => {
  const p = requirePermission(c,'reports:read');
  const { from, to } = parseRange(c);
  const { storeId } = await storeScope(c, p.organizationId);
  const limit = Math.min(pageLimit(c.req.query('limit') ?? '50'), 100);
  const [top, walkIn, refunded, totals] = await Promise.all([
    c.env.DB.prepare(`SELECT o.customer_id AS customerId,cu.name,cu.email,cu.phone,
     COUNT(*) AS orderCount,COALESCE(SUM(o.total_minor),0) AS grossSalesMinor,COALESCE(SUM(o.cost_total_minor),0) AS cogsMinor,
     MAX(o.created_at) AS lastOrderAt,
     (SELECT MIN(x.created_at) FROM orders x WHERE x.organization_id=o.organization_id AND x.customer_id=o.customer_id AND x.status IN ${SOLD}) AS firstOrderAt
     FROM orders o JOIN customers cu ON cu.id=o.customer_id AND cu.organization_id=o.organization_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY o.customer_id,cu.name,cu.email,cu.phone ORDER BY grossSalesMinor DESC LIMIT ?`).bind(p.organizationId, from, to, storeId, storeId, limit).all<{
      customerId: string; name: string; email: string | null; phone: string | null; orderCount: number;
      grossSalesMinor: number; cogsMinor: number; lastOrderAt: number; firstOrderAt: number;
    }>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS orderCount,COALESCE(SUM(total_minor),0) AS grossSalesMinor FROM orders
     WHERE organization_id=? AND customer_id IS NULL AND status IN ${SOLD} AND created_at>=? AND created_at<? AND (?='' OR store_id=?)`)
      .bind(p.organizationId, from, to, storeId, storeId).first<{ orderCount: number; grossSalesMinor: number }>(),
    c.env.DB.prepare(`SELECT o.customer_id AS customerId,COALESCE(SUM(rf.amount_minor),0) AS refundedMinor
     FROM refunds rf JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND o.customer_id IS NOT NULL AND rf.created_at>=? AND rf.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY o.customer_id`).bind(p.organizationId, from, to, storeId, storeId).all<{ customerId: string; refundedMinor: number }>(),
    c.env.DB.prepare(`SELECT COUNT(DISTINCT customer_id) AS customers FROM orders
     WHERE organization_id=? AND customer_id IS NOT NULL AND status IN ${SOLD} AND created_at>=? AND created_at<? AND (?='' OR store_id=?)`)
      .bind(p.organizationId, from, to, storeId, storeId).first<{ customers: number }>(),
  ]);
  const refMap = new Map(refunded.results.map(r => [r.customerId, Number(r.refundedMinor)]));
  const rows = top.results.map(r => {
    const grossSalesMinor = Number(r.grossSalesMinor), refundedMinor = refMap.get(r.customerId) ?? 0;
    return {
      customerId: r.customerId, name: r.name, email: r.email, phone: r.phone,
      orderCount: Number(r.orderCount), grossSalesMinor, refundedMinor,
      netSalesMinor: grossSalesMinor - refundedMinor,
      averageOrderMinor: Math.round(grossSalesMinor / Math.max(1, Number(r.orderCount))),
      lastOrderAt: Number(r.lastOrderAt), firstOrderAt: Number(r.firstOrderAt),
      isNew: Number(r.firstOrderAt) >= from,
    };
  });
  return c.json(asData({
    identifiedCustomers: Number(totals?.customers ?? 0),
    newCustomers: rows.filter(r => r.isNew).length,
    walkIn: { orderCount: Number(walkIn?.orderCount ?? 0), grossSalesMinor: Number(walkIn?.grossSalesMinor ?? 0) },
    rows,
  }));
});

/** Tax by effective rate. The rate is derived from each line's tax over its taxable amount because lines do not store a rate. */
reports.get('/reports/taxes', async c => {
  const p = requirePermission(c,'reports:read');
  const { from, to } = parseRange(c);
  const { storeId } = await storeScope(c, p.organizationId);
  const rate = `CASE WHEN COALESCE(oi.taxable_minor,0)>0 THEN CAST(ROUND(oi.tax_minor*10000.0/oi.taxable_minor) AS INTEGER) ELSE 0 END`;
  const [sold, refunded] = await Promise.all([
    c.env.DB.prepare(`SELECT ${rate} AS rateBps,COALESCE(oi.tax_mode,'exclusive') AS taxMode,
     COUNT(DISTINCT o.id) AS orderCount,COALESCE(SUM(oi.taxable_minor),0) AS taxableMinor,
     COALESCE(SUM(oi.tax_minor),0) AS taxMinor,COALESCE(SUM(oi.total_minor),0) AS grossMinor
     FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY rateBps,taxMode ORDER BY rateBps DESC`).bind(p.organizationId, from, to, storeId, storeId).all<{
      rateBps: number; taxMode: string; orderCount: number; taxableMinor: number; taxMinor: number; grossMinor: number;
    }>(),
    c.env.DB.prepare(`SELECT ${rate} AS rateBps,COALESCE(oi.tax_mode,'exclusive') AS taxMode,
     COALESCE(SUM(ri.tax_minor),0) AS refundedTaxMinor,COALESCE(SUM(ri.amount_minor-ri.tax_minor),0) AS refundedTaxableMinor
     FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id JOIN orders o ON o.id=rf.order_id
     JOIN order_items oi ON oi.id=ri.order_item_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY rateBps,taxMode`).bind(p.organizationId, from, to, storeId, storeId).all<{
      rateBps: number; taxMode: string; refundedTaxMinor: number; refundedTaxableMinor: number;
    }>(),
  ]);
  const ref = new Map(refunded.results.map(r => [`${r.rateBps}:${r.taxMode}`, r]));
  const rows = sold.results.map(r => {
    const f = ref.get(`${r.rateBps}:${r.taxMode}`);
    const refundedTaxMinor = Number(f?.refundedTaxMinor ?? 0);
    return {
      rateBps: Number(r.rateBps), taxMode: r.taxMode, orderCount: Number(r.orderCount),
      taxableMinor: Number(r.taxableMinor), taxMinor: Number(r.taxMinor), grossMinor: Number(r.grossMinor),
      refundedTaxMinor, netTaxMinor: Number(r.taxMinor) - refundedTaxMinor,
      netTaxableMinor: Number(r.taxableMinor) - Number(f?.refundedTaxableMinor ?? 0),
    };
  });
  return c.json(asData({
    totalTaxMinor: rows.reduce((a, r) => a + r.taxMinor, 0),
    totalRefundedTaxMinor: rows.reduce((a, r) => a + r.refundedTaxMinor, 0),
    totalNetTaxMinor: rows.reduce((a, r) => a + r.netTaxMinor, 0),
    rows,
  }));
});

/** Cash-up history: every register session closed in the period with its counted-versus-expected variance, plus any still open. */
reports.get('/reports/registers', async c => {
  const p = requirePermission(c,'reports:read');
  const { from, to } = parseRange(c);
  const { storeId } = await storeScope(c, p.organizationId);
  const limit = Math.min(pageLimit(c.req.query('limit') ?? '50'), 100);
  const rows = await c.env.DB.prepare(`SELECT rs.id,rs.register_id AS registerId,r.name AS registerName,s.id AS storeId,s.name AS storeName,
   uo.email AS openedByEmail,uc.email AS closedByEmail,rs.opened_at AS openedAt,rs.closed_at AS closedAt,
   rs.opening_cash_minor AS openingCashMinor,rs.closing_cash_minor AS countedCashMinor,
   rs.expected_cash_at_close_minor AS expectedCashMinor,rs.cash_variance_at_close_minor AS varianceMinor,rs.close_notes AS notes,
   (SELECT COUNT(*) FROM orders o WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id AND o.status IN ${SOLD}) AS orderCount,
   (SELECT COALESCE(SUM(o.total_minor),0) FROM orders o WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id AND o.status IN ${SOLD}) AS salesMinor
   FROM register_sessions rs JOIN registers r ON r.id=rs.register_id AND r.organization_id=rs.organization_id
   JOIN stores s ON s.id=r.store_id AND s.organization_id=rs.organization_id
   LEFT JOIN users uo ON uo.id=rs.opened_by LEFT JOIN users uc ON uc.id=rs.closed_by
   WHERE rs.organization_id=? AND (?='' OR s.id=?)
   AND ((rs.closed_at IS NOT NULL AND rs.closed_at>=? AND rs.closed_at<?) OR (rs.closed_at IS NULL AND rs.opened_at<?))
   ORDER BY COALESCE(rs.closed_at,rs.opened_at) DESC LIMIT ?`).bind(p.organizationId, storeId, storeId, from, to, to, limit).all<Record<string, unknown>>();
  const sessions = rows.results.map(r => ({
    ...r,
    orderCount: Number(r.orderCount), salesMinor: Number(r.salesMinor),
    openingCashMinor: Number(r.openingCashMinor),
    countedCashMinor: r.countedCashMinor === null ? null : Number(r.countedCashMinor),
    expectedCashMinor: r.expectedCashMinor === null ? null : Number(r.expectedCashMinor),
    varianceMinor: r.varianceMinor === null ? null : Number(r.varianceMinor),
    status: r.closedAt ? 'closed' : 'open',
  }));
  const closed = sessions.filter(s => s.status === 'closed' && s.varianceMinor !== null);
  return c.json(asData({
    sessionCount: closed.length,
    openCount: sessions.filter(s => s.status === 'open').length,
    exactCount: closed.filter(s => s.varianceMinor === 0).length,
    netVarianceMinor: closed.reduce((a, s) => a + (s.varianceMinor ?? 0), 0),
    shortMinor: closed.reduce((a, s) => a + Math.min(0, s.varianceMinor ?? 0), 0),
    overMinor: closed.reduce((a, s) => a + Math.max(0, s.varianceMinor ?? 0), 0),
    sessions,
  }));
});

/** Stock health: what is out, low, dead or well covered. `days` is the look-back used for sell-through and dead stock. */
reports.get('/reports/stock-health', async c => {
  const p = requirePermission(c,'reports:read');
  const { storeId } = await storeScope(c, p.organizationId);
  const days = Math.min(Math.max(Math.trunc(Number(c.req.query('days') ?? 30)) || 30, 7), 365);
  const since = now() - days * 86400;
  const base = `FROM stock_balances sb
   JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id AND v.track_stock=1
   JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id AND pr.status='active'
   JOIN stores s ON s.id=sb.store_id AND s.organization_id=sb.organization_id
   LEFT JOIN categories ca ON ca.id=pr.category_id AND ca.organization_id=pr.organization_id
   LEFT JOIN (SELECT oi.variant_id AS variantId,o.store_id AS storeId,SUM(oi.quantity) AS sold
     FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? GROUP BY oi.variant_id,o.store_id) sold
     ON sold.variantId=sb.variant_id AND sold.storeId=sb.store_id
   WHERE sb.organization_id=? AND (?='' OR sb.store_id=?)`;
  const health = `CASE WHEN sb.quantity<=0 THEN 'out' WHEN sb.quantity<=sb.low_stock_threshold THEN 'low'
   WHEN COALESCE(sold.sold,0)=0 THEN 'dead' ELSE 'healthy' END`;
  const [counts, rows] = await Promise.all([
    c.env.DB.prepare(`SELECT ${health} AS health,COUNT(*) AS items,COALESCE(SUM(CASE WHEN sb.quantity>0 THEN sb.quantity ELSE 0 END),0) AS units,
     COALESCE(SUM(CASE WHEN sb.quantity>0 THEN sb.total_cost_minor ELSE 0 END),0) AS costMinor
     ${base} GROUP BY health`).bind(p.organizationId, since, p.organizationId, storeId, storeId).all<{ health: string; items: number; units: number; costMinor: number }>(),
    c.env.DB.prepare(`SELECT ${health} AS health,sb.store_id AS storeId,s.name AS storeName,sb.variant_id AS variantId,
     pr.name AS productName,v.name AS variantName,v.sku,COALESCE(ca.name,'Uncategorized') AS categoryName,
     sb.quantity AS onHand,sb.low_stock_threshold AS threshold,sb.total_cost_minor AS costMinor,v.price_minor AS priceMinor,
     COALESCE(sold.sold,0) AS soldUnits
     ${base}
     AND (sb.quantity<=0 OR sb.quantity<=sb.low_stock_threshold OR COALESCE(sold.sold,0)=0)
     ORDER BY CASE ${health} WHEN 'out' THEN 0 WHEN 'low' THEN 1 ELSE 2 END,sb.total_cost_minor DESC LIMIT 300`)
      .bind(p.organizationId, since, p.organizationId, storeId, storeId).all<Record<string, unknown>>(),
  ]);
  const byStatus = new Map(counts.results.map(r => [r.health, r]));
  const sum = (s: string) => ({ items: Number(byStatus.get(s)?.items ?? 0), units: Number(byStatus.get(s)?.units ?? 0), costMinor: Number(byStatus.get(s)?.costMinor ?? 0) });
  return c.json(asData({
    days,
    out: sum('out'), low: sum('low'), dead: sum('dead'), healthy: sum('healthy'),
    rows: rows.results.map(r => {
      const onHand = Number(r.onHand), sold = Number(r.soldUnits);
      const { health, ...rest } = r;
      return {
        ...rest, status: health, onHand, threshold: Number(r.threshold), costMinor: Number(r.costMinor), priceMinor: Number(r.priceMinor), soldUnits: sold,
        // Days the current stock lasts at the recent selling pace; null when nothing sold, so it is never shown as infinite.
        daysOfCover: onHand > 0 && sold > 0 ? Math.round((onHand / sold) * days) : null,
      };
    }),
  }));
});

/* ---------- Saved views ---------- */
const scopes = ['orders', 'products', 'inventory', 'customers', 'reports'] as const;
const viewBody = z.object({
  scope: z.enum(scopes),
  name: z.string().trim().min(1).max(60),
  filters: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).refine(v => Object.keys(v).length <= 20),
});

reports.get('/saved-views', async c => {
  const p = principal(c);
  const scope = c.req.query('scope') ?? '';
  if (!(scopes as readonly string[]).includes(scope)) fail('VALIDATION_ERROR', 'Unknown view scope.', 422);
  const rows = await c.env.DB.prepare(`SELECT id,scope,name,filters_json AS filtersJson,created_at AS createdAt FROM saved_views
   WHERE organization_id=? AND user_id=? AND scope=? ORDER BY name COLLATE NOCASE LIMIT 30`).bind(p.organizationId, p.userId, scope).all<{ id: string; scope: string; name: string; filtersJson: string; createdAt: number }>();
  return c.json(asData(rows.results.map(r => ({ id: r.id, scope: r.scope, name: r.name, createdAt: r.createdAt, filters: JSON.parse(r.filtersJson) as Record<string, unknown> }))));
});

reports.post('/saved-views', async c => {
  const p = principal(c);
  const body = parseBody(await jsonBody(c), viewBody);
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM saved_views WHERE organization_id=? AND user_id=? AND scope=?').bind(p.organizationId, p.userId, body.scope).first<{ n: number }>();
  if (Number(count?.n ?? 0) >= 30) fail('VIEW_LIMIT', 'You can keep up to 30 saved views per page. Delete one first.', 409);
  const id = apiId();
  // Same name replaces the old view, so "save" on an existing view updates it.
  try {
    await c.env.DB.prepare(`INSERT INTO saved_views(id,organization_id,user_id,scope,name,filters_json,created_at) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(organization_id,user_id,scope,name) DO UPDATE SET filters_json=excluded.filters_json`)
      .bind(id, p.organizationId, p.userId, body.scope, body.name, JSON.stringify(body.filters), now()).run();
  } catch (err) { sqlError(err); }
  const saved = await c.env.DB.prepare('SELECT id FROM saved_views WHERE organization_id=? AND user_id=? AND scope=? AND name=?').bind(p.organizationId, p.userId, body.scope, body.name).first<{ id: string }>();
  return c.json(asData({ id: saved?.id ?? id, scope: body.scope, name: body.name, filters: body.filters, createdAt: now() }), 201);
});

reports.delete('/saved-views/:id', async c => {
  const p = principal(c);
  await c.env.DB.prepare('DELETE FROM saved_views WHERE id=? AND organization_id=? AND user_id=?').bind(c.req.param('id'), p.organizationId, p.userId).run();
  return c.json(asData({ deleted: true }));
});

/* ---------- Emailed report schedules ---------- */
const scheduleBody = z.object({
  recipientEmail: z.string().trim().toLowerCase().email().max(254),
  frequency: z.enum(['daily', 'weekly', 'monthly']),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  sendHour: z.number().int().min(0).max(23).default(7),
  storeId: z.string().uuid().nullable().optional(),
  enabled: z.boolean().default(true),
});

const scheduleSelect = `SELECT sc.id,sc.store_id AS storeId,st.name AS storeName,sc.recipient_email AS recipientEmail,sc.frequency,sc.weekday,
 sc.send_hour AS sendHour,sc.enabled,sc.last_run_at AS lastRunAt,sc.last_status AS lastStatus,sc.created_at AS createdAt
 FROM report_schedules sc LEFT JOIN stores st ON st.id=sc.store_id`;
const shapeSchedule = (r: Record<string, unknown>) => ({ ...r, enabled: Number(r.enabled) === 1 });

reports.get('/report-schedules', async c => {
  const p = requirePermission(c,'members:manage');
  const rows = await c.env.DB.prepare(`${scheduleSelect} WHERE sc.organization_id=? ORDER BY sc.created_at DESC LIMIT 50`).bind(p.organizationId).all<Record<string, unknown>>();
  return c.json(asData(rows.results.map(shapeSchedule)));
});

reports.post('/report-schedules', async c => {
  const p = requirePermission(c,'members:manage');
  await requireVerifiedEmail(c, p.userId);
  const body = parseBody(await jsonBody(c), scheduleBody);
  if (body.frequency === 'weekly' && body.weekday == null) fail('VALIDATION_ERROR', 'Choose a weekday for a weekly report.', 422);
  if (body.storeId) {
    const ok = await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(body.storeId, p.organizationId).first();
    if (!ok) fail('NOT_FOUND', 'Store not found.', 404);
  }
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM report_schedules WHERE organization_id=?').bind(p.organizationId).first<{ n: number }>();
  if (Number(count?.n ?? 0) >= 10) fail('SCHEDULE_LIMIT', 'You can keep up to 10 scheduled reports.', 409);
  const id = apiId();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO report_schedules(id,organization_id,store_id,created_by,recipient_email,frequency,weekday,send_hour,enabled,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id, p.organizationId, body.storeId ?? null, p.userId, body.recipientEmail, body.frequency,
      body.frequency === 'weekly' ? body.weekday ?? 1 : null, body.sendHour, body.enabled ? 1 : 0, now()),
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(), p.organizationId, p.userId, 'report_schedule.created', id, JSON.stringify({ frequency: body.frequency }), now()),
  ]);
  const row = await c.env.DB.prepare(`${scheduleSelect} WHERE sc.id=? AND sc.organization_id=?`).bind(id, p.organizationId).first<Record<string, unknown>>();
  return c.json(asData(shapeSchedule(row ?? {})), 201);
});

reports.patch('/report-schedules/:id', async c => {
  const p = requirePermission(c,'members:manage');
  const body = parseBody(await jsonBody(c), z.object({ enabled: z.boolean() }));
  const res = await c.env.DB.prepare('UPDATE report_schedules SET enabled=?,attempts=0 WHERE id=? AND organization_id=?').bind(body.enabled ? 1 : 0, c.req.param('id'), p.organizationId).run();
  if (!res.meta.changes) fail('NOT_FOUND', 'Schedule not found.', 404);
  const row = await c.env.DB.prepare(`${scheduleSelect} WHERE sc.id=? AND sc.organization_id=?`).bind(c.req.param('id'), p.organizationId).first<Record<string, unknown>>();
  return c.json(asData(shapeSchedule(row ?? {})));
});

reports.delete('/report-schedules/:id', async c => {
  const p = requirePermission(c,'members:manage');
  const res = await c.env.DB.prepare('DELETE FROM report_schedules WHERE id=? AND organization_id=?').bind(c.req.param('id'), p.organizationId).run();
  if (!res.meta.changes) fail('NOT_FOUND', 'Schedule not found.', 404);
  return c.json(asData({ deleted: true }));
});

/* ---------- Digest builder and cron runner ---------- */
type ScheduleRow = {
  id: string; organizationId: string; storeId: string | null; recipientEmail: string; frequency: 'daily' | 'weekly' | 'monthly';
  weekday: number | null; sendHour: number; lastPeriodEnd: number | null; attempts: number;
};

function moneyFormatter(currency: string) {
  let fmt: Intl.NumberFormat;
  try { fmt = new Intl.NumberFormat('en', { style: 'currency', currency }); } catch { fmt = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' }); }
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return (minor: number) => fmt.format(minor / 10 ** digits);
}

const pct = (bps: number) => (bps / 100).toFixed(1) + '%';
const change = (now: number, before: number) => before === 0 ? (now === 0 ? 'no change' : 'new') : `${now >= before ? '+' : ''}${(((now - before) / Math.abs(before)) * 100).toFixed(1)}%`;

/** Plain-text digest. Money comes from the same buildSummary the app uses; the previous equal period gives the comparison. */
export async function buildDigest(env: Bindings, s: Pick<ScheduleRow, 'organizationId' | 'storeId' | 'frequency'>, from: number, to: number, label: string, offsetSec: number): Promise<{ subject: string; text: string }> {
  const org = await env.DB.prepare('SELECT name,currency FROM organizations WHERE id=?').bind(s.organizationId).first<{ name: string; currency: string }>();
  const store = s.storeId ? await env.DB.prepare('SELECT name FROM stores WHERE id=? AND organization_id=?').bind(s.storeId, s.organizationId).first<{ name: string }>() : null;
  const storeId = s.storeId ?? '';
  const [cur, prev, top] = await Promise.all([
    buildSummary(env.DB, s.organizationId, storeId, from, to, offsetSec),
    buildSummary(env.DB, s.organizationId, storeId, from - (to - from), from, offsetSec),
    env.DB.prepare(`SELECT oi.name_snapshot AS name,SUM(oi.quantity) AS units,SUM(oi.total_minor) AS grossMinor
     FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE o.organization_id=? AND o.status IN ${SOLD} AND o.created_at>=? AND o.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY oi.variant_id,oi.name_snapshot ORDER BY grossMinor DESC LIMIT 5`).bind(s.organizationId, from, to, storeId, storeId).all<{ name: string; units: number; grossMinor: number }>(),
  ]);
  const stock = await env.DB.prepare(`SELECT
   COALESCE(SUM(CASE WHEN sb.quantity<=0 THEN 1 ELSE 0 END),0) AS outCount,
   COALESCE(SUM(CASE WHEN sb.quantity>0 AND sb.quantity<=sb.low_stock_threshold THEN 1 ELSE 0 END),0) AS lowCount
   FROM stock_balances sb JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id AND v.track_stock=1
   WHERE sb.organization_id=? AND (?='' OR sb.store_id=?)`).bind(s.organizationId, storeId, storeId).first<{ outCount: number; lowCount: number }>();
  const money = moneyFormatter(org?.currency ?? 'USD');
  const pad = (a: string, b: string, c: string) => `${a.padEnd(24)}${b.padStart(14)}   ${c}`;
  const kind = s.frequency === 'daily' ? 'Daily' : s.frequency === 'weekly' ? 'Weekly' : 'Monthly';
  const lines = [
    `${org?.name ?? 'Your store'}${store ? ' · ' + store.name : ''}`,
    `${kind} sales report · ${label}`,
    '',
    pad('', 'This period', 'vs previous'),
    pad('Net revenue (excl. tax)', money(cur.netRevenueExclTaxMinor), change(cur.netRevenueExclTaxMinor, prev.netRevenueExclTaxMinor)),
    pad('Orders', String(cur.orderCount), change(cur.orderCount, prev.orderCount)),
    pad('Gross sales', money(cur.grossSalesMinor), change(cur.grossSalesMinor, prev.grossSalesMinor)),
    pad('Gross profit', money(cur.grossProfitMinor), change(cur.grossProfitMinor, prev.grossProfitMinor)),
    pad('Margin', pct(cur.grossMarginBps), ''),
    pad('Refunds', money(cur.refundedMinor), change(cur.refundedMinor, prev.refundedMinor)),
    pad('Tax collected (net)', money(cur.netTaxMinor), ''),
    '',
    'Payment mix',
    ...cur.byTender.map(t => `  ${t.method.replace(/_/g, ' ').padEnd(22)}${money(t.amountMinor).padStart(14)}`),
    ...(cur.byTender.length ? [] : ['  No payments in this period.']),
    '',
    'Top products',
    ...top.results.map((r, i) => `  ${i + 1}. ${r.name} — ${Number(r.units)} sold, ${money(Number(r.grossMinor))}`),
    ...(top.results.length ? [] : ['  No sales in this period.']),
    '',
    `Stock: ${Number(stock?.outCount ?? 0)} out of stock, ${Number(stock?.lowCount ?? 0)} running low.`,
    '',
    'Open the Reports page in Storefront for the full breakdown.',
    'You receive this because a Storefront owner scheduled it. They can change or stop it under Reports > Scheduled.',
  ];
  return { subject: `${kind} report · ${org?.name ?? 'Storefront'} · ${label}`, text: lines.join('\n') + '\n' };
}

/** Called from scheduled(). Each window is claimed with a compare-and-set before sending so two overlapping runs never double-send. */
export async function runReportSchedules(env: Bindings, sender: (to: string, subject: string, text: string) => Promise<void>, nowSec = now()): Promise<number> {
  const due = await env.DB.prepare(`SELECT sc.id,sc.organization_id AS organizationId,sc.store_id AS storeId,sc.recipient_email AS recipientEmail,
   sc.frequency,sc.weekday,sc.send_hour AS sendHour,sc.last_period_end AS lastPeriodEnd,sc.attempts,
   COALESCE(st.timezone,(SELECT timezone FROM stores x WHERE x.organization_id=sc.organization_id ORDER BY x.created_at LIMIT 1),'UTC') AS timezone
   FROM report_schedules sc LEFT JOIN stores st ON st.id=sc.store_id WHERE sc.enabled=1 LIMIT 100`).all<ScheduleRow & { timezone: string }>();
  let sent = 0;
  for (const s of due.results) {
    const offset = tzOffsetSeconds(s.timezone, new Date(nowSec * 1000));
    const win = dueWindow(s, nowSec, offset);
    if (!win || (s.lastPeriodEnd !== null && s.lastPeriodEnd >= win.to)) continue;
    const claim = await env.DB.prepare('UPDATE report_schedules SET last_period_end=?,last_run_at=?,attempts=attempts+1,last_status=? WHERE id=? AND (last_period_end IS NULL OR last_period_end<?)')
      .bind(win.to, nowSec, 'sending', s.id, win.to).run();
    if (!claim.meta.changes) continue;
    try {
      const digest = await buildDigest(env, s, win.from, win.to, win.label, offset);
      await sender(s.recipientEmail, digest.subject, digest.text);
      await env.DB.prepare('UPDATE report_schedules SET last_status=?,attempts=0 WHERE id=?').bind('sent', s.id).run();
      sent++;
    } catch (err) {
      // Release the claim so the next tick retries, up to four attempts per window. Only a code is stored, never mail server text.
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : 'SEND_FAILED';
      // After the fourth failed attempt the window is given up on, so a broken mailbox cannot block every later report.
      const giveUp = s.attempts + 1 >= 4;
      await env.DB.prepare('UPDATE report_schedules SET last_period_end=?,last_status=?,attempts=? WHERE id=?')
        .bind(giveUp ? win.to : s.lastPeriodEnd, 'failed: ' + code.slice(0, 40) + (giveUp ? ' (gave up)' : ''), giveUp ? 0 : s.attempts + 1, s.id).run();
    }
  }
  return sent;
}

export default reports;

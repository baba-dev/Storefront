import { Hono } from 'hono';
import { z } from 'zod';
import {
  allocateCogsOutflow,
  allocateRefundLine,
  allocateReturnCogs,
  calculateMarginBps,
  fiscalYearCode,
  normalizeStoreCode,
  quoteSale,
  type SaleVariant,
} from '@storefront/domain';
import { checkoutRequestSchema, checkoutQuoteRequestSchema, type CheckoutQuoteRequest } from '@storefront/contracts';
import type { AppEnv, ApiContext } from './types';
import { asData, apiId, now, fail, jsonBody, pageLimit, parseBody, principal, requirePermission, sqlError } from './types';
import { pepper, sha256 } from './security';

const sales = new Hono<AppEnv>();

// Evaluated within the D1 UPDATE, not from a potentially stale pre-close API read.
const expectedCashSql = `(SELECT rs.opening_cash_minor
 + COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay JOIN orders o ON o.id=pay.order_id
  WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id
   AND o.status IN ('completed','partially_returned','returned') AND pay.method='cash'),0)
 + COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm
  WHERE cm.organization_id=rs.organization_id AND cm.register_session_id=rs.id),0)
 - COALESCE((SELECT SUM(rf.amount_minor) FROM refunds rf JOIN orders o ON o.id=rf.order_id
  WHERE rf.organization_id=rs.organization_id AND rf.method='cash'
   AND (rf.cash_session_id=rs.id OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0)
 FROM register_sessions rs WHERE rs.id=register_sessions.id)`;

const id = z.string().uuid();
const minor = z.number().int().nonnegative().safe();

const activeSession = async (c: ApiContext, sessionId: string) => {
  const p = principal(c);
  const row = await c.env.DB.prepare(`SELECT s.id,s.register_id AS registerId,r.store_id AS storeId,s.opening_cash_minor AS openingCashMinor
 FROM register_sessions s JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
 WHERE s.id=? AND s.organization_id=? AND s.closed_at IS NULL`).bind(sessionId, p.organizationId).first<{
    id: string; registerId: string; storeId: string; openingCashMinor: number;
  }>();
  if (!row) fail('SESSION_CLOSED', 'Register session is not open.', 409);
  return row!;
};

async function verifyOverrideToken(
  c: ApiContext,
  rawToken: string,
  action: 'discount' | 'refund' | 'drawer_open',
  registerSessionId?: string
): Promise<{ id: string; managerId: string }> {
  const p = principal(c);
  const tokenHash = await sha256(`${pepper(c)}:override:${rawToken}`);
  const row = await c.env.DB.prepare(`SELECT id,manager_id AS managerId,action,register_session_id AS registerSessionId,expires_at AS expiresAt,used_at AS usedAt
   FROM override_tokens WHERE organization_id=? AND token_hash=? LIMIT 1`)
    .bind(p.organizationId, tokenHash).first<{
      id: string; managerId: string; action: string; registerSessionId: string | null; expiresAt: number; usedAt: number | null;
    }>();
  if (!row || row.action !== action) fail('INVALID_OVERRIDE', 'Manager override token is invalid.', 403);
  if (row.registerSessionId !== null && row.registerSessionId !== (registerSessionId ?? null))
    fail('INVALID_OVERRIDE', 'Manager override belongs to another shift.', 403);
  if (row.usedAt !== null) fail('OVERRIDE_ALREADY_USED', 'Manager override has already been used.', 409);
  if (row.expiresAt < now()) fail('OVERRIDE_EXPIRED', 'Manager override token has expired.', 403);
  return { id: row.id, managerId: row.managerId };
}

function tzOffsetSeconds(timeZone: string): number {
  try {
    const d = new Date();
    const utc = new Date(d.toLocaleString('en-US', { timeZone: 'UTC' }));
    const local = new Date(d.toLocaleString('en-US', { timeZone }));
    return Math.round((local.getTime() - utc.getTime()) / 1000);
  } catch {
    return 0;
  }
}

sales.get('/register-sessions', async c => {
  const p = requirePermission(c,'register:open');
  const storeId = c.req.query('storeId') ?? '';
  const registerId = c.req.query('registerId') ?? '';
  const status = c.req.query('status') ?? '';
  const limit = pageLimit(c.req.query('limit'));
  const cursor = c.req.query('cursor') ?? '';
  let beforeAt = 0, beforeId = '';
  if (cursor) {
    const [t, entryId, ...extra] = cursor.split(':');
    beforeAt = Number(t); beforeId = entryId ?? '';
    if (extra.length || !Number.isSafeInteger(beforeAt) || beforeAt < 0 || !id.safeParse(beforeId).success)
      fail('VALIDATION_ERROR', 'Invalid shift cursor.', 422);
  }
  const range = cursor ? ' AND (s.opened_at<? OR (s.opened_at=? AND s.id<?))' : '';
  const statusFilter = status === 'open' ? ' AND s.closed_at IS NULL' : status === 'closed' ? ' AND s.closed_at IS NOT NULL' : '';
  const params: unknown[] = [p.organizationId, storeId, storeId, registerId, registerId];
  if (cursor) params.push(beforeAt, beforeAt, beforeId);
  params.push(limit + 1);
  const rows = await c.env.DB.prepare(`SELECT s.id,s.register_id AS registerId,r.name AS registerName,
   r.store_id AS storeId,st.name AS storeName,s.opened_by AS openedBy,u.email AS openedByEmail,
   s.opened_at AS openedAt,s.closed_at AS closedAt,s.opening_cash_minor AS openingCashMinor,
   s.closing_cash_minor AS closingCashMinor,s.expected_cash_at_close_minor AS expectedCashAtCloseMinor,
   s.cash_variance_at_close_minor AS cashVarianceAtCloseMinor,s.close_notes AS closeNotes
   FROM register_sessions s
   JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
   JOIN stores st ON st.id=r.store_id AND st.organization_id=s.organization_id
   LEFT JOIN users u ON u.id=s.opened_by
   WHERE s.organization_id=? AND (?='' OR r.store_id=?) AND (?='' OR s.register_id=?)${statusFilter}${range}
   ORDER BY s.opened_at DESC,s.id DESC LIMIT ?`).bind(...params).all<Record<string, unknown>>();
  const items = rows.results.slice(0, limit);
  const last = items.at(-1);
  return c.json({ data: items, page: { cursor: rows.results.length > limit && last ? `${last.openedAt}:${last.id}` : null } });
});

sales.post('/register-sessions/open', async c => {
  const p = requirePermission(c,'register:open');
  const body = parseBody(await jsonBody(c), z.object({ registerId: id, openingCashMinor: minor.default(0) }));
  const reg = await c.env.DB.prepare('SELECT store_id AS storeId FROM registers WHERE id=? AND organization_id=? AND active=1').bind(body.registerId, p.organizationId).first();
  if (!reg) fail('NOT_FOUND', 'Register not found.', 404);
  const idValue = apiId(), timestamp = now();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO register_sessions(id,organization_id,register_id,opened_by,opened_at,opening_cash_minor) VALUES(?,?,?,?,?,?)')
        .bind(idValue, p.organizationId, body.registerId, p.userId, timestamp, body.openingCashMinor),
      c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
        .bind(apiId(), p.organizationId, p.userId, 'register.opened', idValue, timestamp),
    ]);
  } catch (err) { sqlError(err); }
  return c.json(asData({ id: idValue, registerId: body.registerId, openingCashMinor: body.openingCashMinor, openedAt: timestamp }), 201);
});

sales.get('/register-sessions/active', async c => {
  const p = requirePermission(c,'register:open'), registerId = c.req.query('registerId');
  if (!registerId) fail('VALIDATION_ERROR', 'registerId is required.', 422);
  const row = await c.env.DB.prepare(`SELECT s.id,s.register_id AS registerId,s.opened_at AS openedAt,s.opening_cash_minor AS openingCashMinor
 FROM register_sessions s JOIN registers r ON r.id=s.register_id
 WHERE s.register_id=? AND s.organization_id=? AND r.organization_id=? AND s.closed_at IS NULL`)
    .bind(registerId, p.organizationId, p.organizationId).first();
  return c.json(asData(row));
});

sales.post('/register-sessions/:id/drawer-open', async c => {
  const p = requirePermission(c,'register:open'), sessionId = c.req.param('id');
  const body = parseBody(await jsonBody(c), z.object({
    reason: z.string().trim().min(3).max(180),
    overrideToken: z.string().min(16).max(256).optional(),
  }));
  const session = await activeSession(c, sessionId);
  if (p.role === 'cashier' && !body.overrideToken)
    fail('FORBIDDEN', 'Cashier No Sale drawer openings require manager approval.', 403);
  const override = body.overrideToken ? await verifyOverrideToken(c, body.overrideToken, 'drawer_open', session.id) : null;
  const ts = now();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(), p.organizationId, p.userId, 'register.drawer_opened', session.id,
        JSON.stringify({ reason: body.reason, overrideActorId: override?.managerId ?? null }), ts),
  ];
  if (override) stmts.push(c.env.DB.prepare('UPDATE override_tokens SET used_at=? WHERE id=?').bind(ts, override.id));
  try { await c.env.DB.batch(stmts); } catch (err) { sqlError(err); }
  return c.json(asData({ sessionId: session.id, openedAt: ts }), 201);
});

sales.get('/register-sessions/:id/summary', async c => {
  const p = requirePermission(c,'register:close'), sessionId = c.req.param('id');
  const session = await c.env.DB.prepare(`SELECT rs.id,rs.register_id AS registerId,r.name AS registerName,
   r.store_id AS storeId,st.name AS storeName,rs.opened_at AS openedAt,
   rs.opening_cash_minor AS openingCashMinor,rs.closed_at AS closedAt,rs.closing_cash_minor AS closingCashMinor,
   rs.expected_cash_at_close_minor AS expectedCashAtCloseMinor,rs.cash_variance_at_close_minor AS cashVarianceAtCloseMinor,
   rs.closed_by AS closedBy,rs.close_notes AS closeNotes
   FROM register_sessions rs
   JOIN registers r ON r.id=rs.register_id AND r.organization_id=rs.organization_id
   JOIN stores st ON st.id=r.store_id AND st.organization_id=rs.organization_id
   WHERE rs.id=? AND rs.organization_id=?`).bind(sessionId, p.organizationId).first<Record<string, unknown>>();
  if (!session) fail('NOT_FOUND', 'Register session not found.', 404);
  const byMethod = await c.env.DB.prepare(`SELECT pay.method,COUNT(*) AS transactions,COALESCE(SUM(pay.amount_minor),0) AS amountMinor
 FROM order_payments pay JOIN orders o ON o.id=pay.order_id
 WHERE o.organization_id=? AND o.register_session_id=? AND o.status IN ('completed','partially_returned','returned')
 GROUP BY pay.method`).bind(p.organizationId, sessionId).all();
  const cash = byMethod.results.find(x => x.method === 'cash');
  const movements = await c.env.DB.prepare(`SELECT COUNT(*) AS movementCount,
  COALESCE(SUM(amount_minor),0) AS amountMinor,
  COALESCE(SUM(CASE WHEN amount_minor>0 THEN amount_minor ELSE 0 END),0) AS cashInMinor,
  -COALESCE(SUM(CASE WHEN amount_minor<0 THEN amount_minor ELSE 0 END),0) AS cashOutMinor
  FROM cash_movements WHERE organization_id=? AND register_session_id=?`)
    .bind(p.organizationId, sessionId).first<{
      movementCount: number; amountMinor: number; cashInMinor: number; cashOutMinor: number;
    }>();
  const refunds = await c.env.DB.prepare(`SELECT COALESCE(SUM(rf.amount_minor),0) AS amountMinor FROM refunds rf JOIN orders o ON o.id=rf.order_id WHERE rf.organization_id=? AND (rf.cash_session_id=? OR (rf.cash_session_id IS NULL AND o.register_session_id=?)) AND rf.method='cash'`).bind(p.organizationId, sessionId, sessionId).first<{ amountMinor: number }>();
  const audit = await c.env.DB.prepare(`SELECT COUNT(*) AS closeAuditCount
  FROM audit_log WHERE organization_id=? AND action='register.closed' AND target_id=?`)
    .bind(p.organizationId, sessionId).first<{ closeAuditCount: number }>();
  const expected = Number(session.openingCashMinor) + Number(cash?.amountMinor ?? 0) + Number(movements?.amountMinor ?? 0) - Number(refunds?.amountMinor ?? 0);
  const snapped = session.closedAt !== null && session.expectedCashAtCloseMinor !== null;
  return c.json(asData({
    session,
    payments: byMethod.results,
    cashSalesMinor: Number(cash?.amountMinor ?? 0),
    cashInMinor: Number(movements?.cashInMinor ?? 0),
    cashOutMinor: Number(movements?.cashOutMinor ?? 0),
    cashRefundMinor: Number(refunds?.amountMinor ?? 0),
    cashMovementCount: Number(movements?.movementCount ?? 0),
    closeAuditCount: Number(audit?.closeAuditCount ?? 0),
    cashSnapshotDriftMinor: snapped ? expected - Number(session.expectedCashAtCloseMinor) : 0,
    expectedCashMinor: snapped ? Number(session.expectedCashAtCloseMinor) : expected,
    cashDifferenceMinor: snapped ? Number(session.cashVarianceAtCloseMinor) :
      session.closingCashMinor === null ? null : Number(session.closingCashMinor) - expected,
  }));
});

// Server ledger for manager reconciliation. Cursor is a stable timestamp+UUID
// pair so movements created in the same second never disappear between pages.
sales.get('/register-sessions/:id/cash-movements', async c => {
  const p = requirePermission(c,'register:close'), sessionId = c.req.param('id');
  if (!id.safeParse(sessionId).success) fail('VALIDATION_ERROR', 'Invalid shift ID.', 422);
  const belongs = await c.env.DB.prepare(
    'SELECT 1 FROM register_sessions WHERE id=? AND organization_id=?'
  ).bind(sessionId, p.organizationId).first();
  if (!belongs) fail('NOT_FOUND', 'Register session not found.', 404);
  const limit = pageLimit(c.req.query('limit'));
  const cursor = c.req.query('cursor') ?? '';
  let beforeAt = 0, beforeId = '';
  if (cursor) {
    const [time, entryId, ...extra] = cursor.split(':');
    beforeAt = Number(time); beforeId = entryId ?? '';
    if (extra.length || !Number.isSafeInteger(beforeAt) || beforeAt < 0 || !id.safeParse(beforeId).success)
      fail('VALIDATION_ERROR', 'Invalid cash ledger cursor.', 422);
  }
  const range = cursor ? ' AND (cm.created_at<? OR (cm.created_at=? AND cm.id<?))' : '';
  const params: unknown[] = [p.organizationId, sessionId];
  if (cursor) params.push(beforeAt, beforeAt, beforeId);
  params.push(limit + 1);
  const rows = await c.env.DB.prepare(`
  SELECT cm.id,cm.amount_minor AS amountMinor,cm.reason,cm.actor_id AS actorId,
   cm.created_at AS createdAt,req.request_key AS idempotencyKey
  FROM cash_movements cm
   LEFT JOIN cash_movement_request_keys req ON req.movement_id=cm.id
    AND req.organization_id=cm.organization_id AND req.register_session_id=cm.register_session_id
  WHERE cm.organization_id=? AND cm.register_session_id=?${range}
  ORDER BY cm.created_at DESC,cm.id DESC LIMIT ?
 `).bind(...params).all<{
    id: string; amountMinor: number; reason: string; actorId: string; createdAt: number;
    idempotencyKey: string | null;
  }>();
  const items = rows.results.slice(0, limit);
  const last = items.at(-1);
  return c.json({
    data: items,
    page: {
      cursor: rows.results.length > limit && last ? `${last.createdAt}:${last.id}` : null,
    },
  });
});

sales.post('/register-sessions/:id/cash-movements', async c => {
  const p = requirePermission(c,'register:close'), sessionId = c.req.param('id');
  const body = parseBody(await jsonBody(c), z.object({
    idempotencyKey: id, amountMinor: z.number().int().safe().refine(x => x !== 0),
    reason: z.string().trim().min(3).max(180),
  }));
  if (c.req.header('Idempotency-Key') !== body.idempotencyKey)
    fail('IDEMPOTENCY_REQUIRED', 'Cash movement requires matching Idempotency-Key header and body.', 422);
  const hash = await sha256(JSON.stringify({ sessionId, amountMinor: body.amountMinor, reason: body.reason }));
  const loadPrior = () => c.env.DB.prepare(`SELECT request_hash AS hash,response_json AS response
  FROM cash_movement_request_keys WHERE organization_id=? AND request_key=?`)
    .bind(p.organizationId, body.idempotencyKey).first<{ hash: string; response: string }>();
  const replay = (prior: { hash: string; response: string }) => {
    if (prior.hash !== hash) fail('DUPLICATE_IDEMPOTENCY_CONFLICT',
      'This cash movement reference was already used for a different request.', 409);
    return c.json(JSON.parse(prior.response));
  };
  const prior = await loadPrior();
  if (prior) return replay(prior);
  const session = await activeSession(c, sessionId);
  const rowId = apiId(), timestamp = now();
  const receipt = asData({ id: rowId, amountMinor: body.amountMinor, reason: body.reason, createdAt: timestamp });
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO cash_movements(id,organization_id,register_session_id,actor_id,amount_minor,reason,created_at) VALUES(?,?,?,?,?,?,?)')
        .bind(rowId, p.organizationId, session.id, p.userId, body.amountMinor, body.reason, timestamp),
      c.env.DB.prepare(`INSERT INTO cash_movement_request_keys
    (organization_id,request_key,register_session_id,request_hash,movement_id,response_json,created_at)
    VALUES(?,?,?,?,?,?,?)`)
        .bind(p.organizationId, body.idempotencyKey, session.id, hash, rowId, JSON.stringify(receipt), timestamp),
      c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
        .bind(apiId(), p.organizationId, p.userId, 'cash.movement', rowId,
          JSON.stringify({ sessionId, amountMinor: body.amountMinor, reason: body.reason, idempotencyKey: body.idempotencyKey }), timestamp),
    ]);
  } catch (err) {
    const committed = await loadPrior();
    if (committed) return replay(committed);
    sqlError(err);
  }
  return c.json(receipt, 201);
});

sales.post('/register-sessions/:id/close', async c => {
  const p = requirePermission(c,'register:close'), sessionId = c.req.param('id');
  const body = parseBody(await jsonBody(c), z.object({
    closingCashMinor: minor, notes: z.string().trim().max(400).optional(),
    idempotencyKey: id.optional(),
  }));
  const requestKey = body.idempotencyKey ?? null;
  const header = c.req.header('Idempotency-Key') ?? null;
  if (header !== requestKey) fail('IDEMPOTENCY_REQUIRED',
    'Close reference must match the Idempotency-Key header and request body.', 422);
  const hash = requestKey ? await sha256(JSON.stringify({
    sessionId, closingCashMinor: body.closingCashMinor, notes: body.notes ?? null,
  })) : null;
  type CloseRow = {
    id: string; closedAt: number | null; closingCashMinor: number | null;
    closeRequestKey: string | null; closeRequestHash: string | null;
  };
  const load = () => c.env.DB.prepare(`SELECT id,closed_at AS closedAt,closing_cash_minor AS closingCashMinor,
  close_request_key AS closeRequestKey,close_request_hash AS closeRequestHash
  FROM register_sessions WHERE id=? AND organization_id=?`)
    .bind(sessionId, p.organizationId).first<CloseRow>();
  const accepted = (row: CloseRow | null) => {
    if (!row) fail('NOT_FOUND', 'Register session not found.', 404);
    if (row.closedAt === null) return null;
    if (requestKey && row.closeRequestKey === requestKey) {
      if (row.closeRequestHash !== hash) fail('DUPLICATE_IDEMPOTENCY_CONFLICT',
        'This close reference has different counted cash or notes.', 409);
      return c.json(asData({
        id: sessionId, closedAt: row.closedAt,
        closingCashMinor: row.closingCashMinor,
      }));
    }
    fail('SESSION_CLOSED', 'This register session was already closed.', 409);
  };
  const earlier = await load();
  const completed = accepted(earlier);
  if (completed) return completed;
  const timestamp = now();
  try {
    const changed = await c.env.DB.prepare(`UPDATE register_sessions
    SET closed_at=?,closing_cash_minor=?,expected_cash_at_close_minor=${expectedCashSql},
    cash_variance_at_close_minor=?-${expectedCashSql},
    closed_by=?,close_request_key=?,close_request_hash=?,close_notes=?
    WHERE id=? AND organization_id=? AND closed_at IS NULL`)
      .bind(timestamp, body.closingCashMinor, body.closingCashMinor, p.userId,
        requestKey, hash, body.notes ?? null, sessionId, p.organizationId).run();
    if ((changed.meta.changes ?? 0) < 1) {
      const race = accepted(await load());
      if (race) return race;
      fail('SESSION_CLOSED', 'Register closed concurrently.', 409);
    }
  } catch (err) {
    const race = accepted(await load());
    if (race) return race;
    sqlError(err);
  }
  return c.json(asData({ id: sessionId, closedAt: timestamp, closingCashMinor: body.closingCashMinor }));
});

async function checkoutCatalog(c:ApiContext,body:CheckoutQuoteRequest,storeId:string){
  const p=principal(c),session={storeId};
  const variantIds = body.lines.map(line => line.variantId);
  const chunks:Record<string,unknown>[][]=[];
  for(let offset=0;offset<variantIds.length;offset+=80){
  const group=variantIds.slice(offset,offset+80),placeholders=group.map(()=>'?').join(',');
  const fetched = await c.env.DB.prepare(`SELECT v.id,v.name,v.sku,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,
 v.currency,v.tax_mode AS taxMode,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,
 v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,v.unit,v.is_bundle AS isBundle,
 COALESCE(sb.quantity,0) AS available,
 COALESCE(sb.version,0) AS stockVersion,COALESCE(sb.total_cost_minor,0) AS totalCostMinor,COALESCE(sb.avg_cost_minor,0) AS avgCostMinor
 FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id AND p.status='active'
 LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.variant_id=v.id AND sb.store_id=?
 WHERE v.organization_id=? AND v.id IN (${placeholders})`).bind(session.storeId, p.organizationId, ...group).all<Record<string,unknown>>();
  chunks.push(fetched.results);
  }
  const variants = new Map<string, SaleVariant>();
  const trackingModes = new Map<string,'none'|'serial'>();
  const batchTracking = new Map<string,boolean>();
  const bundleFlags = new Map<string,boolean>();
  const costPool = new Map<string, { onHand: number; totalCostMinor: number; avgCostMinor: number; costMinor: number; priceBasisQuantity:number; trackStock: boolean }>();
  for (const value of chunks.flat()) {
    const vid = String(value.id);
    const trackStock = Boolean(value.trackStock);
    const available = Number(value.available);
    const costMinor = Number(value.costMinor ?? 0);
    variants.set(vid, {
      id: vid, name: String(value.name), sku: value.sku === null ? null : String(value.sku),
      priceMinor: Number(value.priceMinor), costMinor,
      taxRateBps: Number(value.taxRateBps),
      currency: String(value.currency), taxMode: value.taxMode === 'inclusive' ? 'inclusive' : 'exclusive',
      trackStock, available,priceBasisQuantity:Number(value.priceBasisQuantity??1),quantityScale:Number(value.quantityScale??1),quantityStep:Number(value.quantityStep??1),unit:String(value.unit??'pcs'),
    });
    trackingModes.set(vid,value.trackingMode==='serial'?'serial':'none');
    batchTracking.set(vid,Boolean(value.batchTracking));
    bundleFlags.set(vid,Boolean(value.isBundle));
    costPool.set(vid, {
      onHand: available,
      totalCostMinor: Number(value.totalCostMinor ?? 0),
      avgCostMinor: Number(value.avgCostMinor ?? 0),
      costMinor,priceBasisQuantity:Number(value.priceBasisQuantity??1),
      trackStock,
    });
  }

  return {variants,trackingModes,batchTracking,bundleFlags,costPool,snapshot:chunks.flat().map(v=>({id:String(v.id),price:Number(v.priceMinor),tax:Number(v.taxRateBps),mode:String(v.taxMode),currency:String(v.currency),tracked:Number(v.trackStock),tracking:String(v.trackingMode),batch:Number(v.batchTracking),measurement:String(v.measurementMode),scale:Number(v.quantityScale),basis:Number(v.priceBasisQuantity),step:Number(v.quantityStep),unit:String(v.unit),bundle:Number(v.isBundle),name:String(v.name),sku:v.sku===null?null:String(v.sku),cost:Number(v.costMinor??0),version:Number(v.stockVersion),available:Number(v.available),pool:Number(v.totalCostMinor),avg:Number(v.avgCostMinor)})).sort((a,b)=>a.id.localeCompare(b.id))};
}

type CheckoutCatalog=Awaited<ReturnType<typeof checkoutCatalog>>;
async function quoteSignature(c:ApiContext,body:CheckoutQuoteRequest,storeId:string,rounding:number,snapshot:CheckoutCatalog['snapshot'],expires:number){
 const p=principal(c),encoder=new TextEncoder();
 const value=JSON.stringify(['storefront-checkout-quote-v1',p.organizationId,p.userId,storeId,body.registerSessionId,body.idempotencyKey,body.customerId??null,body.lines.map(l=>[l.variantId,l.quantity,l.discountMinor??0]),rounding,snapshot,expires]);
 const key=await crypto.subtle.importKey('raw',encoder.encode(pepper(c)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
}
function equalSignature(a:string,b:string){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
sales.post('/checkout/quote',async c=>{
 const p=requirePermission(c,'sales:create'),body=parseBody(await jsonBody(c),checkoutQuoteRequestSchema);
 const session=await activeSession(c,body.registerSessionId);
 if(body.customerId&&!await c.env.DB.prepare('SELECT id FROM customers WHERE id=? AND organization_id=?').bind(body.customerId,p.organizationId).first())fail('CUSTOMER_NOT_FOUND','Customer is not part of this business.',404);
 const org=await c.env.DB.prepare('SELECT cash_rounding_minor AS rounding FROM organizations WHERE id=?').bind(p.organizationId).first<{rounding:number}>();
 const rounding=Number(org?.rounding??0),catalog=await checkoutCatalog(c,body,session.storeId);
 let quote:ReturnType<typeof quoteSale>;
 try{quote=quoteSale(body.lines,catalog.variants,{method:'cash',amountMinor:Number.MAX_SAFE_INTEGER},{cashRoundingMinor:0});}
 catch(e){const msg=e instanceof Error?e.message:'Invalid quote';if(msg.includes('INSUFFICIENT_STOCK'))fail('STOCK_CONFLICT','Insufficient inventory for this sale.',409);fail('INVALID_CHECKOUT',msg,422);}
 const expiresAt=now()+300;
 const sig=await quoteSignature(c,body,session.storeId,rounding,catalog.snapshot,expiresAt);
 return c.json(asData({quoteToken:expiresAt+'.'+sig,expiresAt,currency:quote!.currency,cashRoundingMinor:rounding,...quote!.totals,lines:quote!.lines.map(l=>({variantId:l.variantId,quantity:l.quantity,unitPriceMinor:l.unitPriceMinor,discountMinor:l.discountMinor,taxMinor:l.taxMinor,taxMode:l.taxMode,totalMinor:l.totalMinor}))}));
});

sales.post('/checkout', async c => {
  const p = requirePermission(c,'sales:create');
  const body = parseBody(await jsonBody(c), checkoutRequestSchema);
  if (c.req.header('Idempotency-Key') !== body.idempotencyKey)
    fail('IDEMPOTENCY_REQUIRED', 'Idempotency-Key header must match request body.', 422);
  const tenders = body.tenders ?? [body.tender!];
  for (const t of tenders) {
    if (t.method !== 'cash' && t.attestedByCashier !== true)
      fail('ATTESTATION_REQUIRED', 'Card and UPI require explicit cashier attestation; no gateway payment is verified.', 422);
  }
  // A previously accepted checkout must replay before checking its now-used
  // single-use override token. Otherwise a dropped HTTP response produces
  // "override already used" even though the full sale was committed.
  const hash = await sha256(JSON.stringify(body));
  const prior = await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
    .bind(p.organizationId, body.idempotencyKey).first<{ hash: string; response: string }>();
  if (prior) {
    if (prior.hash !== hash) fail('DUPLICATE_IDEMPOTENCY_CONFLICT', 'The idempotency key was used for another request.', 409);
    return c.json(JSON.parse(prior.response));
  }
  const hasDiscount = body.lines.some(line => (line.discountMinor ?? 0) > 0);
  let override: { id: string; managerId: string } | null = null;
  if (hasDiscount && p.role === 'cashier') {
    if (!body.overrideToken) fail('FORBIDDEN', 'Cashiers require manager approval for discounts.', 403);
    override = await verifyOverrideToken(c, body.overrideToken, 'discount', body.registerSessionId);
  }
  const session = await activeSession(c, body.registerSessionId);
  if (body.customerId) {
    const customer = await c.env.DB.prepare('SELECT id FROM customers WHERE id=? AND organization_id=?')
      .bind(body.customerId, p.organizationId).first();
    if (!customer) fail('CUSTOMER_NOT_FOUND', 'Customer is not part of this business.', 404);
  }
  const [orgRow, storeRow] = await Promise.all([
    c.env.DB.prepare('SELECT cash_rounding_minor AS cashRoundingMinor,fiscal_year_start_month AS fiscalYearStartMonth FROM organizations WHERE id=?')
      .bind(p.organizationId).first<{ cashRoundingMinor: number; fiscalYearStartMonth: number }>(),
    c.env.DB.prepare('SELECT name,code,timezone FROM stores WHERE id=? AND organization_id=?')
      .bind(session.storeId, p.organizationId).first<{ name: string; code: string | null; timezone: string }>(),
  ]);
  const {variants,trackingModes,batchTracking,bundleFlags,costPool,snapshot}=await checkoutCatalog(c,body,session.storeId);
  if(body.quoteToken){
    const [expiry,signature]=body.quoteToken.split('.'),expires=Number(expiry);
    if(expires<now())fail('QUOTE_EXPIRED','The original payment quote expired. Verify any payment already received before starting a new sale.',409);
    const expected=await quoteSignature(c,body,session.storeId,Number(orgRow?.cashRoundingMinor??0),snapshot,expires);
    if(!equalSignature(expected,signature??''))fail('QUOTE_CHANGED','The original cart, price, tax or stock quote changed. Reconcile any payment already received.',409);
  }
  const requestedBundleIds=[...bundleFlags].filter(([,enabled])=>enabled).map(([variantId])=>variantId);
  const bundleRows=requestedBundleIds.length?await c.env.DB.prepare(`SELECT bc.bundle_variant_id AS bundleVariantId,bc.component_variant_id AS variantId,bc.quantity,
    v.cost_minor AS costMinor,COALESCE(sb.quantity,0) AS onHand,COALESCE(sb.total_cost_minor,0) AS totalCostMinor,COALESCE(sb.avg_cost_minor,0) AS avgCostMinor
    FROM bundle_components bc JOIN variants v ON v.id=bc.component_variant_id AND v.organization_id=bc.organization_id
    LEFT JOIN stock_balances sb ON sb.organization_id=bc.organization_id AND sb.store_id=? AND sb.variant_id=bc.component_variant_id
    WHERE bc.organization_id=? AND bc.bundle_variant_id IN (${requestedBundleIds.map(()=>'?').join(',')}) ORDER BY bc.bundle_variant_id,bc.component_variant_id`)
    .bind(session.storeId,p.organizationId,...requestedBundleIds).all<{bundleVariantId:string;variantId:string;quantity:number;costMinor:number;onHand:number;totalCostMinor:number;avgCostMinor:number}>():{results:[]};
  const bundleComponents=new Map<string,typeof bundleRows.results>();
  for(const component of bundleRows.results){bundleComponents.set(component.bundleVariantId,[...(bundleComponents.get(component.bundleVariantId)??[]),component]);
    if(!costPool.has(component.variantId))costPool.set(component.variantId,{onHand:Number(component.onHand),totalCostMinor:Number(component.totalCostMinor),avgCostMinor:Number(component.avgCostMinor),costMinor:Number(component.costMinor),priceBasisQuantity:1,trackStock:true});}
  for(const bundleId of requestedBundleIds)if(!(bundleComponents.get(bundleId)?.length))fail('BUNDLE_EMPTY','A bundle has no active component definition.',409);
  const requestedSerialIds=body.lines.flatMap(line=>line.serialItemIds??[]);
  if(new Set(requestedSerialIds).size!==requestedSerialIds.length)fail('DUPLICATE_SERIAL','A serial or IMEI cannot be sold twice in one transaction.',422);
  const serialRows=requestedSerialIds.length?await c.env.DB.prepare(`SELECT id,variant_id AS variantId,store_id AS storeId,identifier,kind,warranty_months AS warrantyMonths,status
    FROM serial_items WHERE organization_id=? AND id IN (${requestedSerialIds.map(()=>'?').join(',')})`).bind(p.organizationId,...requestedSerialIds)
    .all<{id:string;variantId:string;storeId:string;identifier:string;kind:string;warrantyMonths:number;status:string}>():{results:[]};
  const serialById=new Map(serialRows.results.map(row=>[row.id,row]));
  for(const line of body.lines){
    const ids=line.serialItemIds??[],mode=trackingModes.get(line.variantId)??'none';
    const priced=variants.get(line.variantId);if(priced&&line.quantity%(priced.quantityStep??1)!==0)fail('INVALID_QUANTITY_STEP','Weighted quantity does not match the product increment.',422);
    if(mode==='serial'&&ids.length!==line.quantity)fail('SERIAL_REQUIRED','Scan one in-stock serial or IMEI for every serialized unit.',422);
    if(mode!=='serial'&&ids.length)fail('SERIAL_NOT_ALLOWED','Serial identifiers were supplied for an item that does not use serial tracking.',422);
    for(const serialId of ids){const serial=serialById.get(serialId);if(!serial||serial.variantId!==line.variantId||serial.storeId!==session.storeId||serial.status!=='in_stock')fail('SERIAL_UNAVAILABLE','A selected serial or IMEI is no longer available at this store.',409);}
  }
  const batchVariantIds=[...batchTracking].filter(([,enabled])=>enabled).map(([variantId])=>variantId);
  const batchRows=batchVariantIds.length?await c.env.DB.prepare(`SELECT id,variant_id AS variantId,batch_number AS batchNumber,expiry_at AS expiryAt,quantity
    FROM inventory_batches WHERE organization_id=? AND store_id=? AND status='active' AND quantity>0
      AND (expiry_at IS NULL OR expiry_at>=?) AND variant_id IN (${batchVariantIds.map(()=>'?').join(',')})
    ORDER BY CASE WHEN expiry_at IS NULL THEN 1 ELSE 0 END,expiry_at,received_at,id`)
    .bind(p.organizationId,session.storeId,now(),...batchVariantIds).all<{id:string;variantId:string;batchNumber:string;expiryAt:number|null;quantity:number}>():{results:[]};
  const batchPools=new Map<string,Array<{id:string;batchNumber:string;expiryAt:number|null;remaining:number}>>();
  for(const row of batchRows.results)batchPools.set(row.variantId,[...(batchPools.get(row.variantId)??[]),{id:row.id,batchNumber:row.batchNumber,expiryAt:row.expiryAt,remaining:Number(row.quantity)}]);
  const lineBatchAllocations=body.lines.map(line=>{
    if(!batchTracking.get(line.variantId))return [];
    let needed=line.quantity;const allocated:Array<{id:string;batchNumber:string;expiryAt:number|null;quantity:number}>=[];
    for(const batch of batchPools.get(line.variantId)??[]){if(needed<=0)break;const take=Math.min(needed,batch.remaining);if(take>0){allocated.push({...batch,quantity:take});batch.remaining-=take;needed-=take;}}
    if(needed>0)fail('BATCH_UNAVAILABLE','Not enough non-expired batch stock is available for this sale.',409);
    return allocated;
  });
  let quote: ReturnType<typeof quoteSale>;
  try {
    quote = quoteSale(body.lines, variants, tenders, { cashRoundingMinor: Number(orgRow?.cashRoundingMinor ?? 0) });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Invalid checkout';
    if (message.includes('INSUFFICIENT_STOCK')) fail('STOCK_CONFLICT', 'Insufficient inventory for this sale.', 409);
    fail('INVALID_CHECKOUT', message, 422);
  }
  // Legacy journals omit this field and must retain their existing request hash.
  // New clients assert the amount the operator saw; only the server quote sets prices.
  if (body.expectedPayableMinor !== undefined && body.expectedPayableMinor !== quote!.totals.totalMinor)
    fail('PAYABLE_CHANGED', 'The payable amount changed. Verify any cash or external payment already received before creating a new sale.', 409);
  let orderCostTotalMinor = 0;
  const lineCogs = quote!.lines.map((line) => {
    const configured=bundleComponents.get(line.variantId);
    if(configured){
      const components:Array<{variantId:string;quantityPerBundle:number;totalQuantity:number;unitCostMinor:number;cogsTotalMinor:number}>=[];
      let bundleCogs=0;
      for(const component of configured){
        const totalBig=BigInt(component.quantity)*BigInt(line.quantity);
        if(totalBig>BigInt(Number.MAX_SAFE_INTEGER))fail('STOCK_OVERFLOW','Bundle component quantity exceeds supported precision.',422);
        const totalQuantity=Number(totalBig),state=costPool.get(component.variantId)!;
        if(state.onHand<totalQuantity)fail('BUNDLE_STOCK_CONFLICT','A bundle component is no longer available in the required quantity.',409);
        const fallback=state.avgCostMinor>0?state.avgCostMinor:state.costMinor;
        const out=allocateCogsOutflow(state.onHand,state.totalCostMinor,totalQuantity,fallback);
        state.onHand-=totalQuantity;state.totalCostMinor=Math.max(0,state.totalCostMinor-out.totalCostMinor);
        bundleCogs+=out.totalCostMinor;
        if(!Number.isSafeInteger(bundleCogs))fail('MONEY_OVERFLOW','Bundle COGS exceeds supported precision.',422);
        components.push({variantId:component.variantId,quantityPerBundle:Number(component.quantity),totalQuantity,unitCostMinor:out.unitCostMinor,cogsTotalMinor:out.totalCostMinor});
      }
      orderCostTotalMinor+=bundleCogs;if(!Number.isSafeInteger(orderCostTotalMinor))fail('MONEY_OVERFLOW','Order COGS exceeds supported integer precision.',422);
      return {unitCostMinor:Math.round(bundleCogs/line.quantity),cogsTotalMinor:bundleCogs,components};
    }
    const state = costPool.get(line.variantId);
    if (!state || !state.trackStock) {
      const unit = state?.costMinor ?? line.costMinorSnapshot;
      const totalBig = (BigInt(unit) * BigInt(line.quantity)+BigInt(state?.priceBasisQuantity??1)/2n)/BigInt(state?.priceBasisQuantity??1);
      if (totalBig > BigInt(Number.MAX_SAFE_INTEGER))
        fail('MONEY_OVERFLOW', 'Untracked product COGS would exceed integer precision.', 422);
      const total = Number(totalBig);
      orderCostTotalMinor += total;
      if (!Number.isSafeInteger(orderCostTotalMinor))
        fail('MONEY_OVERFLOW', 'Order COGS exceeds supported integer precision.', 422);
      return { unitCostMinor: unit, cogsTotalMinor: total,components:[] };
    }
    const fallback = state.avgCostMinor > 0 ? state.avgCostMinor : Math.round(state.costMinor/state.priceBasisQuantity);
    const out = allocateCogsOutflow(state.onHand, state.totalCostMinor, line.quantity, fallback);
    state.onHand = Math.max(0, state.onHand - line.quantity);
    state.totalCostMinor = Math.max(0, state.totalCostMinor - out.totalCostMinor);
    orderCostTotalMinor += out.totalCostMinor;
    if (!Number.isSafeInteger(orderCostTotalMinor))
      fail('MONEY_OVERFLOW', 'Order COGS exceeds supported integer precision.', 422);
    return { unitCostMinor: out.unitCostMinor, cogsTotalMinor: out.totalCostMinor,components:[] };
  });
  const orderId = apiId(), timestamp = now(), change = quote!.changeMinor, amount = quote!.totals.totalMinor;
  const fyCode = fiscalYearCode(timestamp, Number(orgRow?.fiscalYearStartMonth ?? 4), String(storeRow?.timezone ?? 'UTC'));
  const numberPrefix = `${fyCode}-${normalizeStoreCode(storeRow?.code, storeRow?.name)}-`;
  const primaryMethod = quote!.appliedPayments[0]!.method;
  const responsePayload = {
    id: orderId, orderNumber: '', status: 'completed', currency: quote!.currency, ...quote!.totals,
    roundingMinor: quote!.roundingMinor, changeMinor: change, storeId: session.storeId,
    paymentMethod: primaryMethod, paymentVerification: 'cashier_attested' as const, createdAt: timestamp,
  };
  const responseEnvelope = asData(responsePayload);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(`INSERT INTO checkout_key_fences(organization_id,request_key,kind,created_at)
      VALUES(?,?,CASE WHEN EXISTS(SELECT 1 FROM organizations WHERE id=? AND cash_rounding_minor=?)
       AND NOT EXISTS(SELECT 1 FROM json_each(?) j
        WHERE NOT EXISTS(SELECT 1 FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id AND p.status='active'
         LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.variant_id=v.id AND sb.store_id=?
         WHERE v.organization_id=? AND v.id=json_extract(j.value,'$.id') AND v.price_minor=json_extract(j.value,'$.price')
          AND v.tax_rate_bps=json_extract(j.value,'$.tax') AND v.tax_mode=json_extract(j.value,'$.mode')
          AND v.currency=json_extract(j.value,'$.currency') AND v.track_stock=json_extract(j.value,'$.tracked')
          AND v.tracking_mode=json_extract(j.value,'$.tracking')
          AND v.batch_tracking=json_extract(j.value,'$.batch')
          AND v.measurement_mode=json_extract(j.value,'$.measurement')
          AND v.quantity_scale=json_extract(j.value,'$.scale') AND v.price_basis_quantity=json_extract(j.value,'$.basis')
          AND v.quantity_step=json_extract(j.value,'$.step') AND v.unit=json_extract(j.value,'$.unit')
          AND v.is_bundle=json_extract(j.value,'$.bundle')
          AND v.name=json_extract(j.value,'$.name') AND v.sku IS json_extract(j.value,'$.sku') AND v.cost_minor=json_extract(j.value,'$.cost')
          AND (?=0 OR (COALESCE(sb.version,0)=json_extract(j.value,'$.version') AND COALESCE(sb.quantity,0)=json_extract(j.value,'$.available')
          AND COALESCE(sb.total_cost_minor,0)=json_extract(j.value,'$.pool') AND COALESCE(sb.avg_cost_minor,0)=json_extract(j.value,'$.avg')))))
       THEN 'checkout' ELSE 'stale_quote' END,?)`)
      .bind(p.organizationId,body.idempotencyKey,p.organizationId,Number(orgRow?.cashRoundingMinor??0),JSON.stringify(snapshot),session.storeId,p.organizationId,body.quoteToken?1:0,timestamp),
    c.env.DB.prepare(`INSERT INTO store_counters(organization_id,store_id,fiscal_year_code,next_seq) VALUES(?,?,?,1)
     ON CONFLICT(organization_id,store_id,fiscal_year_code) DO UPDATE SET next_seq=store_counters.next_seq+1`)
      .bind(p.organizationId, session.storeId, fyCode),
    c.env.DB.prepare(`INSERT INTO orders(id,organization_id,store_id,register_session_id,cashier_id,customer_id,order_number,fiscal_year_code,status,currency,subtotal_minor,discount_minor,tax_minor,rounding_minor,total_minor,cost_total_minor,override_actor_id,created_at)
     VALUES(?,?,?,?,?,?,? || printf('%06d',(SELECT next_seq FROM store_counters WHERE organization_id=? AND store_id=? AND fiscal_year_code=?)),?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(orderId, p.organizationId, session.storeId, session.id, p.userId, body.customerId ?? null,
        numberPrefix, p.organizationId, session.storeId, fyCode, fyCode, 'completed', quote!.currency,
        quote!.totals.subtotalMinor, quote!.totals.discountMinor, quote!.totals.taxMinor,
        quote!.roundingMinor, amount, orderCostTotalMinor, override?.managerId ?? null, timestamp),
  ];
  for (let idx = 0; idx < quote!.lines.length; idx += 1) {
    const line = quote!.lines[idx]!;
    const cogs = lineCogs[idx]!;
    const orderItemId=apiId();
    statements.push(c.env.DB.prepare(`INSERT INTO order_items(id,order_id,variant_id,name_snapshot,sku_snapshot,quantity,unit_price_minor,discount_minor,tax_minor,total_minor,tax_mode,taxable_minor,cost_minor_snapshot,cogs_total_minor,quantity_scale_snapshot,price_basis_quantity_snapshot,unit_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(orderItemId, orderId, line.variantId, line.nameSnapshot, line.skuSnapshot, line.quantity, line.unitPriceMinor, line.discountMinor, line.taxMinor, line.totalMinor, line.taxMode, line.taxableMinor, cogs.unitCostMinor, cogs.cogsTotalMinor,line.quantityScale,line.priceBasisQuantity,line.unitSnapshot));
    for(const serialId of body.lines[idx]?.serialItemIds??[]){
      const serial=serialById.get(serialId)!;
      const warrantyExpiresAt=serial.warrantyMonths>0?timestamp+serial.warrantyMonths*30*86400:null;
      statements.push(c.env.DB.prepare(`INSERT INTO order_item_serials
        (order_item_id,serial_item_id,organization_id,store_id,identifier_snapshot,warranty_expires_at) VALUES(?,?,?,?,?,?)`)
        .bind(orderItemId,serial.id,p.organizationId,session.storeId,serial.identifier,warrantyExpiresAt));
    }
    for(const batch of lineBatchAllocations[idx]??[])statements.push(c.env.DB.prepare(`INSERT INTO order_item_batches
      (order_item_id,batch_id,organization_id,store_id,quantity,batch_number_snapshot,expiry_at_snapshot) VALUES(?,?,?,?,?,?,?)`)
      .bind(orderItemId,batch.id,p.organizationId,session.storeId,batch.quantity,batch.batchNumber,batch.expiryAt));
    for(const component of cogs.components){
      statements.push(c.env.DB.prepare(`INSERT INTO order_item_bundle_components
        (order_item_id,organization_id,component_variant_id,quantity_per_bundle,total_quantity,unit_cost_minor_snapshot,cogs_total_minor)
        VALUES(?,?,?,?,?,?,?)`).bind(orderItemId,p.organizationId,component.variantId,component.quantityPerBundle,component.totalQuantity,component.unitCostMinor,component.cogsTotalMinor));
      statements.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(apiId(),p.organizationId,session.storeId,component.variantId,-component.totalQuantity,'bundle_sale',orderId,component.unitCostMinor,-component.cogsTotalMinor,timestamp));
    }
    if (variants.get(line.variantId)?.trackStock) {
      statements.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(apiId(), p.organizationId, session.storeId, line.variantId, -line.quantity, 'sale', orderId, cogs.unitCostMinor, -cogs.cogsTotalMinor, timestamp));
    }
  }
  for (const pay of quote!.appliedPayments) {
    statements.push(c.env.DB.prepare('INSERT INTO order_payments(id,order_id,method,amount_minor,change_minor,status,reference,verification,attested_by_user_id) VALUES(?,?,?,?,?,?,?,?,?)')
      .bind(apiId(), orderId, pay.method, pay.amountMinor, pay.changeMinor, 'confirmed_manual', pay.reference, 'cashier_attested', p.userId));
  }
  statements.push(c.env.DB.prepare(`INSERT INTO idempotency_keys(organization_id,key,request_hash,response,created_at)
   VALUES(?,?,?,json_set(?,'$.data.orderNumber',(SELECT order_number FROM orders WHERE id=?)),?)`)
    .bind(p.organizationId, body.idempotencyKey, hash, JSON.stringify(responseEnvelope), orderId, timestamp));
  statements.push(c.env.DB.prepare('INSERT INTO sync_outbox(id,organization_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)')
    .bind(apiId(), p.organizationId, 'sale.completed', JSON.stringify({ orderId, storeId: session.storeId }), timestamp));
  if (override) {
    statements.push(c.env.DB.prepare('UPDATE override_tokens SET used_at=? WHERE id=?').bind(timestamp, override.id));
    statements.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(), p.organizationId, p.userId, 'sale.discount_overridden', orderId, JSON.stringify({ managerId: override.managerId, discountMinor: quote!.totals.discountMinor }), timestamp));
  }
  try { await c.env.DB.batch(statements); } catch (err) {
    const competing = await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
      .bind(p.organizationId, body.idempotencyKey).first<{ hash: string; response: string }>();
    if (competing) { if (competing.hash === hash) return c.json(JSON.parse(competing.response)); fail('DUPLICATE_IDEMPOTENCY_CONFLICT', 'Idempotency key already used.', 409); }
    const fence = await c.env.DB.prepare('SELECT kind FROM checkout_key_fences WHERE organization_id=? AND request_key=?')
      .bind(p.organizationId, body.idempotencyKey).first<{ kind: string }>();
    if (fence?.kind === 'review') fail('OFFLINE_PAYMENT_ALREADY_REVIEWED',
      'A manager already reconciled this offline payment. Do not replay it or take payment again.', 409);
    const msg = String(err);
    if (msg.includes('SESSION_CLOSED')) fail('SESSION_CLOSED', 'Register was closed before checkout completed.', 409);
    if(msg.includes('CHECK constraint failed')&&msg.includes('kind')){
      const fresh=await checkoutCatalog(c,body,session.storeId);
      if(body.lines.some(line=>{const v=fresh.variants.get(line.variantId);return v?.trackStock&&v.available<line.quantity;}))
        fail('STOCK_CONFLICT','Insufficient inventory for this sale.',409);
      fail('QUOTE_CHANGED','The catalog or inventory changed during checkout. No order was committed.',409);
    }
    if (msg.includes('SERIAL_UNAVAILABLE')) fail('SERIAL_UNAVAILABLE','A selected serial or IMEI was sold or moved before checkout completed. No sale was committed.',409);
    if (msg.includes('BATCH_UNAVAILABLE')) fail('BATCH_UNAVAILABLE','Batch stock changed or expired before checkout completed. No sale was committed.',409);
    sqlError(err);
  }
  const created = await c.env.DB.prepare('SELECT order_number AS orderNumber FROM orders WHERE id=?').bind(orderId).first<{ orderNumber: string | null }>();
  responsePayload.orderNumber = created?.orderNumber ?? orderId.slice(0, 8).toUpperCase();
  return c.json(responseEnvelope, 201);
});

sales.get('/orders', async c => {
  const p = principal(c);
  if (p.role === 'cashier') requirePermission(c,'sales:create'); else requirePermission(c,'sales:read');
  const limit = pageLimit(c.req.query('limit')), cursor = c.req.query('cursor') ?? '';
  const storeId = c.req.query('storeId') ?? '';
  const status = c.req.query('status') ?? '';
  const customerId = c.req.query('customerId') ?? '';
  const search = (c.req.query('search') ?? '').trim().slice(0, 120);
  const from = c.req.query('from') ? Number(c.req.query('from')) : 0;
  const to = c.req.query('to') ? Number(c.req.query('to')) : now() + 86400;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) fail('VALIDATION_ERROR', 'Invalid date range.', 422);
  if (storeId) {
    const belongs = await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(storeId, p.organizationId).first();
    if (!belongs) fail('NOT_FOUND', 'Store not found.', 404);
  }
  let beforeAt = 0, beforeId = '';
  let legacyUuidCursor = false;
  if (cursor) {
    if (cursor.includes(':')) {
      const [t, entryId, ...extra] = cursor.split(':');
      beforeAt = Number(t); beforeId = entryId ?? '';
      if (extra.length || !Number.isSafeInteger(beforeAt) || beforeAt < 0 || !id.safeParse(beforeId).success)
        fail('VALIDATION_ERROR', 'Invalid orders cursor.', 422);
    } else if (id.safeParse(cursor).success) {
      legacyUuidCursor = true;
    } else {
      fail('VALIDATION_ERROR', 'Invalid orders cursor.', 422);
    }
  }
  const pattern = '%' + search.replaceAll('%', '\\%').replaceAll('_', '\\_') + '%';
  const cursorClause = cursor && !legacyUuidCursor
    ? ' AND (o.created_at<? OR (o.created_at=? AND o.id<?))'
    : legacyUuidCursor ? ' AND o.id<?' : '';
  const params: unknown[] = [
    p.organizationId, from, to, storeId, storeId,
    p.role === 'cashier' ? 1 : 0, p.userId,
    status, status, customerId, customerId,
    search, pattern, pattern, pattern, pattern,
  ];
  if (cursor && !legacyUuidCursor) params.push(beforeAt, beforeAt, beforeId);
  else if (legacyUuidCursor) params.push(cursor);
  params.push(limit + 1);

  const rows = await c.env.DB.prepare(`SELECT o.id,o.order_number AS orderNumber,o.store_id AS storeId,
   o.register_session_id AS registerSessionId,o.customer_id AS customerId,cu.name AS customerName,
   o.status,o.currency,o.subtotal_minor AS subtotalMinor,o.discount_minor AS discountMinor,
   o.tax_minor AS taxMinor,o.rounding_minor AS roundingMinor,o.total_minor AS totalMinor,o.created_at AS createdAt,
   (SELECT GROUP_CONCAT(DISTINCT pay.method) FROM order_payments pay WHERE pay.order_id=o.id) AS paymentMethodsCsv
   FROM orders o LEFT JOIN customers cu ON cu.id=o.customer_id AND cu.organization_id=o.organization_id
   WHERE o.organization_id=? AND o.created_at>=? AND o.created_at<?
   AND (?='' OR o.store_id=?) AND (?=0 OR o.cashier_id=?)
   AND (?='' OR o.status=?) AND (?='' OR o.customer_id=?)
   AND (?='' OR COALESCE(o.order_number,'') LIKE ? ESCAPE '\\' OR o.id LIKE ? ESCAPE '\\' OR COALESCE(cu.name,'') LIKE ? ESCAPE '\\' OR COALESCE(cu.phone,'') LIKE ? ESCAPE '\\')
   ${cursorClause}
   ORDER BY o.created_at DESC,o.id DESC LIMIT ?`).bind(...params).all<Record<string, unknown>>();
  const slice = rows.results.slice(0, limit).map(({ paymentMethodsCsv, ...r }) => ({
    ...r,
    paymentMethods: typeof paymentMethodsCsv === 'string' && paymentMethodsCsv ? paymentMethodsCsv.split(',') : [],
  }));
  const last = slice.at(-1) as Record<string, unknown> | undefined;
  return c.json({
    data: slice,
    page: { cursor: rows.results.length > limit && last ? `${last.createdAt}:${last.id}` : null },
  });
});

async function loadOrder(c: ApiContext, orderId: string) {
  const p = principal(c);
  const order = await c.env.DB.prepare(`SELECT o.id,o.order_number AS orderNumber,o.store_id AS storeId,
   o.register_session_id AS registerSessionId,o.cashier_id AS cashierId,u.email AS cashierEmail,
   o.customer_id AS customerId,cu.name AS customerName,cu.tax_id AS customerTaxId,
   o.status,o.currency,o.subtotal_minor AS subtotalMinor,o.discount_minor AS discountMinor,o.tax_minor AS taxMinor,
   o.rounding_minor AS roundingMinor,o.total_minor AS totalMinor,o.created_at AS createdAt
   FROM orders o
   LEFT JOIN users u ON u.id=o.cashier_id
   LEFT JOIN customers cu ON cu.id=o.customer_id AND cu.organization_id=o.organization_id
   WHERE o.id=? AND o.organization_id=?`).bind(orderId, p.organizationId).first<{
    id: string; orderNumber: string | null; storeId: string; registerSessionId: string | null;
    cashierId: string; cashierEmail: string | null; customerId: string | null; customerName: string | null;
    customerTaxId: string | null; status: string; currency: string; subtotalMinor: number;
    discountMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; createdAt: number;
  }>();
  if (!order) fail('NOT_FOUND', 'Order not found.', 404);
  const items = await c.env.DB.prepare(`SELECT id,variant_id AS variantId,name_snapshot AS name,
 sku_snapshot AS sku,oi.quantity,unit_price_minor AS unitPriceMinor,discount_minor AS discountMinor,
 tax_minor AS taxMinor,total_minor AS totalMinor,oi.tax_mode AS taxMode,oi.taxable_minor AS taxableMinor,
 oi.quantity_scale_snapshot AS quantityScale,oi.price_basis_quantity_snapshot AS priceBasisQuantity,oi.unit_snapshot AS unit,
 oi.cost_minor_snapshot AS costMinorSnapshot,oi.cogs_total_minor AS cogsTotalMinor,
 COALESCE(rq.quantity,0) AS returnedQuantity FROM order_items oi
 LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id WHERE oi.order_id=?`).bind(orderId).all();
  const payments = await c.env.DB.prepare('SELECT id,method,amount_minor AS amountMinor,change_minor AS changeMinor,status,reference,verification,attested_by_user_id AS attestedByUserId FROM order_payments WHERE order_id=?').bind(orderId).all();
  const serials=await c.env.DB.prepare(`SELECT ois.order_item_id AS orderItemId,ois.serial_item_id AS id,ois.identifier_snapshot AS identifier,
    si.kind,si.status,ois.warranty_expires_at AS warrantyExpiresAt FROM order_item_serials ois JOIN serial_items si ON si.id=ois.serial_item_id
    WHERE ois.organization_id=? AND ois.order_item_id IN (SELECT id FROM order_items WHERE order_id=?)`).bind(p.organizationId,orderId)
    .all<{orderItemId:string;id:string;identifier:string;kind:string;status:string;warrantyExpiresAt:number|null}>();
  const byItem=new Map<string,typeof serials.results>();
  for(const serial of serials.results)byItem.set(serial.orderItemId,[...(byItem.get(serial.orderItemId)??[]),serial]);
  const batches=await c.env.DB.prepare(`SELECT oib.order_item_id AS orderItemId,oib.batch_id AS id,oib.batch_number_snapshot AS batchNumber,
    oib.expiry_at_snapshot AS expiryAt,oib.quantity,COALESCE(SUM(rib.quantity),0) AS returnedQuantity
    FROM order_item_batches oib LEFT JOIN refund_items ri ON ri.order_item_id=oib.order_item_id
    LEFT JOIN refund_item_batches rib ON rib.refund_item_id=ri.id AND rib.batch_id=oib.batch_id
    WHERE oib.organization_id=? AND oib.order_item_id IN (SELECT id FROM order_items WHERE order_id=?)
    GROUP BY oib.order_item_id,oib.batch_id,oib.batch_number_snapshot,oib.expiry_at_snapshot,oib.quantity`)
    .bind(p.organizationId,orderId).all<{orderItemId:string;id:string;batchNumber:string;expiryAt:number|null;quantity:number;returnedQuantity:number}>();
  const batchesByItem=new Map<string,typeof batches.results>();
  for(const batch of batches.results)batchesByItem.set(batch.orderItemId,[...(batchesByItem.get(batch.orderItemId)??[]),batch]);
  const bundleParts=await c.env.DB.prepare(`SELECT oibc.order_item_id AS orderItemId,oibc.component_variant_id AS variantId,
    oibc.quantity_per_bundle AS quantityPerBundle,oibc.total_quantity AS totalQuantity,oibc.unit_cost_minor_snapshot AS unitCostMinor,
    oibc.cogs_total_minor AS cogsTotalMinor,v.sku,p.name AS productName,v.name AS variantName
    FROM order_item_bundle_components oibc JOIN variants v ON v.id=oibc.component_variant_id AND v.organization_id=oibc.organization_id
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
    WHERE oibc.organization_id=? AND oibc.order_item_id IN (SELECT id FROM order_items WHERE order_id=?)`)
    .bind(p.organizationId,orderId).all<{orderItemId:string;variantId:string;quantityPerBundle:number;totalQuantity:number;unitCostMinor:number;cogsTotalMinor:number;sku:string|null;productName:string;variantName:string}>();
  const bundleByItem=new Map<string,typeof bundleParts.results>();
  for(const component of bundleParts.results)bundleByItem.set(component.orderItemId,[...(bundleByItem.get(component.orderItemId)??[]),component]);
  return { ...order, items: (items.results as Record<string,unknown>[]).map(item=>({...item,serials:byItem.get(String(item.id))??[],batches:batchesByItem.get(String(item.id))??[],bundleComponents:bundleByItem.get(String(item.id))??[]})), payments: payments.results };
}

function stripOrderCosts(order: Awaited<ReturnType<typeof loadOrder>>, role: string) {
  if (role !== 'cashier') return order;
  return {
    ...order,
    items: (order.items as Record<string, unknown>[]).map(({ costMinorSnapshot, cogsTotalMinor, ...rest }) => rest),
  };
}

sales.get('/orders/:id', async c => {
  const p = principal(c);
  if (p.role === 'cashier') requirePermission(c,'sales:create'); else requirePermission(c,'sales:read');
  const order = await loadOrder(c, c.req.param('id'));
  if (p.role === 'cashier' && order.cashierId !== p.userId) fail('FORBIDDEN', 'Cashiers can view only their own sales.', 403);
  return c.json(asData(stripOrderCosts(order, p.role)));
});

sales.get('/orders/:id/receipt', async c => {
  const p = principal(c);
  if (p.role === 'cashier') requirePermission(c,'sales:create'); else requirePermission(c,'sales:read');
  const order = await loadOrder(c, c.req.param('id'));
  if (p.role === 'cashier' && order.cashierId !== p.userId) fail('FORBIDDEN', 'Cashiers can print only their own receipts.', 403);
  const store = await c.env.DB.prepare('SELECT name,address FROM stores WHERE id=? AND organization_id=?').bind(order.storeId, p.organizationId).first();
  const organization = await c.env.DB.prepare('SELECT name,currency,receipt_header AS receiptHeader,receipt_footer AS receiptFooter,tax_id AS taxId FROM organizations WHERE id=?').bind(p.organizationId).first();
  return c.json(asData({ organization, store, order }));
});

sales.post('/orders/:id/returns', async c => {
  const actor = principal(c), orderId = c.req.param('id');
  const schema = z.object({
    idempotencyKey: id, registerSessionId: id.optional(),
    overrideToken: z.string().min(16).max(256).optional(),
    reason: z.string().trim().min(3).max(250),
    method: z.enum(['cash', 'external_card', 'manual_upi']), attestedByCashier: z.boolean().optional(),
    items: z.array(z.object({ orderItemId: id, quantity: z.number().int().positive(), restock: z.boolean().default(false),
      serialItemIds: z.array(id).max(100).optional() })).min(1).max(100),
  });
  const body = parseBody(await jsonBody(c), schema);
  if (c.req.header('Idempotency-Key') !== body.idempotencyKey)
    fail('IDEMPOTENCY_REQUIRED', 'Refund requires matching Idempotency-Key header and body.', 422);
  if (body.method === 'cash' && !body.registerSessionId)
    fail('REFUND_REGISTER_REQUIRED', 'An open register session is required for a cash refund.', 422);
  if (body.method !== 'cash' && body.attestedByCashier !== true)
    fail('ATTESTATION_REQUIRED', 'External card and UPI refunds require explicit cashier attestation.', 422);
  if (new Set(body.items.map(i => i.orderItemId)).size !== body.items.length)
    fail('DUPLICATE_RETURN_LINE', 'A return item cannot be repeated.', 422);
  const hash = await sha256(JSON.stringify({ orderId, ...body }));
  const loadPrior = () => c.env.DB.prepare(
    `SELECT k.request_hash AS hash,k.response_json AS response,r.actor_id AS actorId
     FROM refund_request_keys k JOIN refunds r ON r.id=k.refund_id AND r.organization_id=k.organization_id
     WHERE k.organization_id=? AND k.key=?`
  ).bind(actor.organizationId, body.idempotencyKey).first<{ hash: string; response: string; actorId: string }>();
  // An uncertain refund response must replay the accepted, immutable response
  // before rejecting the consumed single-use manager token. Cashier replays are
  // restricted to the original actor; this NEVER authorizes a new refund.
  const previous = await loadPrior();
  if (previous) {
    if (previous.hash !== hash) fail('DUPLICATE_IDEMPOTENCY_CONFLICT', 'Refund reference was used for a different request.', 409);
    if (actor.role === 'cashier') {
      if (previous.actorId !== actor.userId)
        fail('FORBIDDEN', 'Only the original cashier may recover this refund reference.', 403);
    } else {
      requirePermission(c,'sales:refund');
    }
    return c.json(JSON.parse(previous.response));
  }
  let override: { id: string; managerId: string } | null = null;
  if (actor.role === 'cashier' && body.overrideToken) {
    override = await verifyOverrideToken(c, body.overrideToken, 'refund', body.registerSessionId);
  }
  const p = override ? actor : requirePermission(c,'sales:refund');
  const fenceKey='refund:'+body.idempotencyKey;
  const existingFence=await c.env.DB.prepare('SELECT kind FROM checkout_key_fences WHERE organization_id=? AND request_key=?').bind(p.organizationId,fenceKey).first<{kind:string}>();
  if(existingFence?.kind==='review')fail('REFUND_ALREADY_REVIEWED','This refund was reconciled by a manager. Do not repeat the payout.',409);
  const order = await loadOrder(c, orderId);
  if (!['completed', 'partially_returned'].includes(order.status))
    fail('ORDER_NOT_REFUNDABLE', 'Order is not eligible for another refund.', 409);
  const refundId = apiId(), timestamp = now(), stmts: D1PreparedStatement[] = [];
  const itemMap = new Map((order.items as Record<string, unknown>[]).map(item => [String(item.id), item]));
  const returned = new Map((order.items as Record<string, unknown>[]).map(item => [String(item.id), Number(item.returnedQuantity ?? 0)]));
  let totalMinor = 0, taxRefundMinor = 0, cogsReversedMinor = 0;
  const allocations: { refundItemId:string; item: Record<string, unknown>; quantity: number; before: number; restock: boolean; serialItemIds: string[]; batches:Array<{id:string;quantity:number}>;bundleComponents:Array<{variantId:string;quantity:number;unitCostMinor:number;cogsMinor:number}>; amountMinor: number; taxMinor: number; cogsMinor: number }[] = [];
  const requestedSerials = new Set<string>();
  for (const requested of body.items) {
    const line = itemMap.get(requested.orderItemId);
    if (!line) fail('NOT_FOUND', 'Order item not found.', 404);
    const sold = Number(line.quantity), before = returned.get(requested.orderItemId) ?? 0;
    if (before + requested.quantity > sold) fail('REFUND_QUANTITY_EXCEEDED', 'Refund exceeds the purchased quantity.', 409);
    const lineSerials = Array.isArray(line.serials) ? line.serials as Array<{id:string;status:string}> : [];
    const serialItemIds = requested.serialItemIds ?? [];
    if (lineSerials.length > 0) {
      if (serialItemIds.length !== requested.quantity)
        fail('RETURN_SERIAL_REQUIRED', 'Choose the exact serial or IMEI for every serialized unit being returned.', 422);
      const eligible = new Set(lineSerials.filter(serial => serial.status === 'sold').map(serial => serial.id));
      for (const serialId of serialItemIds) {
        if (!eligible.has(serialId)) fail('SERIAL_UNAVAILABLE', 'A selected serial is not sold on this order line or was already returned.', 409);
        if (requestedSerials.has(serialId)) fail('DUPLICATE_SERIAL', 'A serial cannot be returned twice in one request.', 422);
        requestedSerials.add(serialId);
      }
    } else if (serialItemIds.length > 0) fail('SERIAL_NOT_TRACKED', 'This order line is not serial tracked.', 422);
    const lineBatches=Array.isArray(line.batches)?line.batches as Array<{id:string;quantity:number;returnedQuantity:number;expiryAt:number|null}>:[];
    let batchNeeded=requested.quantity;const batchReturns:Array<{id:string;quantity:number}>=[];
    for(const batch of lineBatches.sort((a,b)=>(a.expiryAt??Number.MAX_SAFE_INTEGER)-(b.expiryAt??Number.MAX_SAFE_INTEGER))){
      if(batchNeeded<=0)break;const available=Number(batch.quantity)-Number(batch.returnedQuantity);const take=Math.min(batchNeeded,available);
      if(take>0){batchReturns.push({id:batch.id,quantity:take});batchNeeded-=take;}
    }
    if(lineBatches.length>0&&batchNeeded>0)fail('BATCH_RETURN_EXCEEDED','Returned batch quantity exceeds the original batch allocation.',409);
    let allocation: { amountMinor: number; taxMinor: number };
    try {
      allocation = allocateRefundLine({ quantity: sold, totalMinor: Number(line.totalMinor), taxMinor: Number(line.taxMinor) }, before, requested.quantity);
    } catch { fail('INVALID_REFUND', 'Refund arithmetic exceeds supported precision.', 422); }
    const origCogsTotal = Number(line.cogsTotalMinor ?? 0) > 0
      ? Number(line.cogsTotalMinor)
      : Number(line.costMinorSnapshot ?? 0) * sold;
    let cogsMinor = allocateReturnCogs(origCogsTotal, sold, before, requested.quantity);
    const soldBundleComponents=Array.isArray(line.bundleComponents)?line.bundleComponents as Array<{variantId:string;quantityPerBundle:number;cogsTotalMinor:number}>:[];
    const returnedBundleComponents=soldBundleComponents.map(component=>{
      const quantity=Number(component.quantityPerBundle)*requested.quantity;
      const componentCogs=allocateReturnCogs(Number(component.cogsTotalMinor),sold,before,requested.quantity);
      return {variantId:component.variantId,quantity,unitCostMinor:quantity>0?Math.round(componentCogs/quantity):0,cogsMinor:componentCogs};
    });
    if(returnedBundleComponents.length)cogsMinor=returnedBundleComponents.reduce((sum,component)=>sum+component.cogsMinor,0);
    totalMinor += allocation!.amountMinor; taxRefundMinor += allocation!.taxMinor;
    if (requested.restock && line.variantId) cogsReversedMinor += cogsMinor;
    if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(taxRefundMinor) || !Number.isSafeInteger(cogsReversedMinor))
      fail('AMOUNT_OVERFLOW', 'Refund exceeds supported currency precision.', 422);
    allocations.push({ refundItemId:apiId(),item: line, quantity: requested.quantity, before, restock: requested.restock, serialItemIds,batches:batchReturns,bundleComponents:returnedBundleComponents, ...allocation!, cogsMinor });
  }
  const response = asData({
    id: refundId, orderId: order.id, amountMinor: totalMinor,
    taxMinor: taxRefundMinor, method: body.method, refundVerification: 'cashier_attested',
    cashSessionId: body.method === 'cash' ? body.registerSessionId : null, createdAt: timestamp,
  });
  stmts.push(c.env.DB.prepare('INSERT INTO checkout_key_fences(organization_id,request_key,kind,created_at) VALUES(?,?,?,?)').bind(p.organizationId,fenceKey,'checkout',timestamp));
  stmts.push(c.env.DB.prepare(
    'INSERT INTO refunds(id,organization_id,order_id,actor_id,amount_minor,reason,method,cash_session_id,cogs_reversed_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
  ).bind(refundId, p.organizationId, order.id, p.userId, totalMinor, body.reason, body.method,
    body.method === 'cash' ? body.registerSessionId! : null, cogsReversedMinor, timestamp));
  for (const entry of allocations) {
    stmts.push(c.env.DB.prepare(
      'INSERT INTO refund_items(id,refund_id,order_item_id,quantity,amount_minor,tax_minor,restock,returned_before,cogs_minor) VALUES(?,?,?,?,?,?,?,?,?)'
    ).bind(entry.refundItemId, refundId, entry.item.id, entry.quantity, entry.amountMinor, entry.taxMinor,
      entry.restock ? 1 : 0, entry.before, entry.cogsMinor));
    if (entry.restock && entry.item.variantId && entry.bundleComponents.length===0) {
      const unitCostMinor = entry.cogsMinor > 0
        ? Number((BigInt(entry.cogsMinor) + BigInt(entry.quantity) / 2n) / BigInt(entry.quantity))
        : 0;
      stmts.push(c.env.DB.prepare(
        'INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)'
      ).bind(apiId(), p.organizationId, order.storeId, entry.item.variantId, entry.quantity, 'return', refundId, unitCostMinor, entry.cogsMinor, timestamp));
    }
    for (const serialItemId of entry.serialItemIds) {
      stmts.push(c.env.DB.prepare(`UPDATE serial_items SET status=?,updated_at=?
        WHERE id=? AND organization_id=? AND sold_order_item_id=? AND status='sold'`)
        .bind(entry.restock ? 'in_stock' : 'returned', timestamp, serialItemId, p.organizationId, entry.item.id));
    }
    for(const batch of entry.batches)stmts.push(c.env.DB.prepare('INSERT INTO refund_item_batches(refund_item_id,batch_id,organization_id,quantity) VALUES(?,?,?,?)')
      .bind(entry.refundItemId,batch.id,p.organizationId,batch.quantity));
    if(entry.restock)for(const component of entry.bundleComponents)stmts.push(c.env.DB.prepare(
      'INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,order.storeId,component.variantId,component.quantity,'bundle_return',refundId,component.unitCostMinor,component.cogsMinor,timestamp));
  }
  stmts.push(c.env.DB.prepare(`UPDATE orders
  SET status=CASE WHEN EXISTS(
   SELECT 1 FROM order_items oi LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id
   WHERE oi.order_id=? AND COALESCE(rq.quantity,0)<oi.quantity
  ) THEN 'partially_returned' ELSE 'returned' END
  WHERE id=? AND organization_id=? AND status IN ('completed','partially_returned')`)
    .bind(order.id, order.id, p.organizationId));
  stmts.push(c.env.DB.prepare(
    'INSERT INTO refund_request_keys(organization_id,key,order_id,request_hash,refund_id,response_json,created_at) VALUES(?,?,?,?,?,?,?)'
  ).bind(p.organizationId, body.idempotencyKey, order.id, hash, refundId, JSON.stringify(response), timestamp));
  stmts.push(c.env.DB.prepare(
    'INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)'
  ).bind(apiId(), p.organizationId, p.userId, 'sale.refunded', order.id,
    JSON.stringify({ refundId, amountMinor: totalMinor, taxMinor: taxRefundMinor, verification: 'cashier_attested', overrideActorId: override?.managerId ?? null }), timestamp));
  if (override) stmts.push(c.env.DB.prepare('UPDATE override_tokens SET used_at=? WHERE id=?').bind(timestamp, override.id));
  try { await c.env.DB.batch(stmts); } catch (err) {
    const competing = await loadPrior();
    if (competing) {
      if (competing.hash === hash) return c.json(JSON.parse(competing.response));
      fail('DUPLICATE_IDEMPOTENCY_CONFLICT', 'Refund reference was used for another request.', 409);
    }
    const fenced=await c.env.DB.prepare('SELECT kind FROM checkout_key_fences WHERE organization_id=? AND request_key=?').bind(p.organizationId,fenceKey).first<{kind:string}>();
    if(fenced?.kind==='review')fail('REFUND_ALREADY_REVIEWED','This refund was reconciled by a manager. Do not repeat the payout.',409);
    sqlError(err);
  }
  return c.json(response, 201);
});

sales.post('/orders/:id/return-reviews',async c=>{
 const p=requirePermission(c,'sales:refund'),orderId=c.req.param('id');
 const body=parseBody(await jsonBody(c),z.object({
  idempotencyKey:id,resolution:z.enum(['payout_not_made','payout_reconciled_outside_storefront']),
  note:z.string().trim().min(12).max(600)
 }));
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Review requires the original refund reference.',422);
 await loadOrder(c,orderId);
 const fenceKey='refund:'+body.idempotencyKey,detail=JSON.stringify({orderId,...body});
 const findCommitted=()=>c.env.DB.prepare('SELECT refund_id FROM refund_request_keys WHERE organization_id=? AND key=?').bind(p.organizationId,body.idempotencyKey).first();
 const findReview=()=>c.env.DB.prepare("SELECT id,detail_json AS detail FROM audit_log WHERE organization_id=? AND action='refund.recovery_reviewed' AND target_id=? LIMIT 1").bind(p.organizationId,fenceKey).first<{id:string;detail:string}>();
 if(await findCommitted())fail('REFUND_ALREADY_RECORDED','The original refund was recorded. Recover the original request instead of reviewing it.',409);
 const prior=await findReview();
 if(prior){if(prior.detail!==detail)fail('RECOVERY_REVIEW_CONFLICT','This refund reference was reviewed differently.',409);return c.json(asData({id:prior.id,alreadyReviewed:true}));}
 const reviewId=apiId(),timestamp=now();
 try{await c.env.DB.batch([
   c.env.DB.prepare(`INSERT INTO checkout_key_fences(organization_id,request_key,kind,created_at)
    VALUES(?,?,CASE WHEN NOT EXISTS(SELECT 1 FROM refund_request_keys WHERE organization_id=? AND key=?) THEN 'review' ELSE 'refund_already_recorded' END,?)`)
    .bind(p.organizationId,fenceKey,p.organizationId,body.idempotencyKey,timestamp),
   c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(reviewId,p.organizationId,p.userId,'refund.recovery_reviewed',fenceKey,detail,timestamp)
 ]);}catch(e){
   if(await findCommitted())fail('REFUND_ALREADY_RECORDED','The original refund was recorded. Recover the original request.',409);
   const concurrent=await findReview();
   if(concurrent){if(concurrent.detail!==detail)fail('RECOVERY_REVIEW_CONFLICT','This refund reference was reviewed differently.',409);return c.json(asData({id:concurrent.id,alreadyReviewed:true}));}
   sqlError(e);
 }
 return c.json(asData({id:reviewId,alreadyReviewed:false}),201);
});

sales.get('/reports/summary', async c => {
  const p = requirePermission(c,'reports:read'), storeId = c.req.query('storeId') ?? '';
  const from = Number(c.req.query('from') ?? 0), to = Number(c.req.query('to') ?? now() + 1);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) fail('VALIDATION_ERROR', 'Invalid date range.', 422);
  let offsetSec = 0;
  if (storeId) {
    const st = await c.env.DB.prepare('SELECT timezone FROM stores WHERE id=? AND organization_id=?').bind(storeId, p.organizationId).first<{ timezone: string }>();
    if (!st) fail('NOT_FOUND', 'Store not found.', 404);
    offsetSec = tzOffsetSeconds(st.timezone);
  }
  const [row, refunds, refundedTaxes, shrinkageRow, tenderRows, dayRows] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS orderCount,COALESCE(SUM(total_minor),0) AS grossSalesMinor,
     COALESCE(SUM(tax_minor),0) AS taxMinor,COALESCE(SUM(cost_total_minor),0) AS grossCogsMinor
     FROM orders WHERE organization_id=? AND status IN ('completed','partially_returned','returned') AND created_at>=? AND created_at<?
     AND (?='' OR store_id=?)`).bind(p.organizationId, from, to, storeId, storeId).first<{
      orderCount: number; grossSalesMinor: number; taxMinor: number; grossCogsMinor: number;
    }>(),
    c.env.DB.prepare(`SELECT COALESCE(SUM(rf.amount_minor),0) AS refundedMinor,
     COALESCE(SUM(rf.cogs_reversed_minor),0) AS restockedCogsMinor
     FROM refunds rf JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
     AND (?='' OR o.store_id=?)`).bind(p.organizationId, from, to, storeId, storeId).first<{ refundedMinor: number; restockedCogsMinor: number }>(),
    c.env.DB.prepare(`SELECT COALESCE(SUM(ri.tax_minor),0) AS value
     FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
     AND (?='' OR o.store_id=?)`).bind(p.organizationId, from, to, storeId, storeId).first<{ value: number }>(),
    c.env.DB.prepare(`SELECT COALESCE(SUM(-cost_delta_minor),0) AS shrinkageMinor
     FROM stock_movements
     WHERE organization_id=? AND reason IN ('damaged','lost','stocktake','correction','revaluation')
     AND created_at>=? AND created_at<? AND (?='' OR store_id=?)`).bind(p.organizationId, from, to, storeId, storeId).first<{ shrinkageMinor: number }>(),
    c.env.DB.prepare(`SELECT pay.method,COUNT(*) AS count,COALESCE(SUM(pay.amount_minor),0) AS amountMinor
     FROM order_payments pay JOIN orders o ON o.id=pay.order_id
     WHERE o.organization_id=? AND o.status IN ('completed','partially_returned','returned') AND o.created_at>=? AND o.created_at<?
     AND (?='' OR o.store_id=?) GROUP BY pay.method`).bind(p.organizationId, from, to, storeId, storeId).all<{
      method: string; count: number; amountMinor: number;
    }>(),
    c.env.DB.prepare(`SELECT date(o.created_at + ?, 'unixepoch') AS date,
     COALESCE(SUM(o.total_minor),0) AS amountMinor,
     COALESCE(SUM(o.cost_total_minor),0) AS cogsMinor
     FROM orders o WHERE o.organization_id=? AND o.status IN ('completed','partially_returned','returned') AND o.created_at>=? AND o.created_at<?
     AND (?='' OR o.store_id=?) GROUP BY date ORDER BY date ASC LIMIT 90`).bind(offsetSec, p.organizationId, from, to, storeId, storeId).all<{
      date: string; amountMinor: number; cogsMinor: number;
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
  const grossMarginBps = calculateMarginBps(netRevenueExclTaxMinor, netCogsMinor);
  const shrinkageMinor = Number(shrinkageRow?.shrinkageMinor ?? 0);
  return c.json(asData({
    orderCount: Number(row?.orderCount ?? 0),
    grossSalesMinor,
    taxMinor,
    refundedMinor,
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
    grossMarginBps,
    shrinkageMinor,
    byTender: tenderRows.results.map(t => ({ method: t.method, count: Number(t.count), amountMinor: Number(t.amountMinor) })),
    byDay: dayRows.results.map(d => ({ date: d.date, amountMinor: Number(d.amountMinor), cogsMinor: Number(d.cogsMinor) })),
  }));
});

sales.get('/reports/products', async c => {
  const p = requirePermission(c,'reports:read'), from = Number(c.req.query('from') ?? 0), to = Number(c.req.query('to') ?? now() + 1);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) fail('VALIDATION_ERROR', 'Invalid date range.', 422);
  const storeId = c.req.query('storeId') ?? '';
  const [rows, refRows] = await Promise.all([
    c.env.DB.prepare(`SELECT oi.variant_id AS variantId,oi.name_snapshot AS name,COALESCE(oi.sku_snapshot,'') AS sku,
     SUM(oi.quantity) AS unitsSold,SUM(oi.total_minor) AS grossSalesMinor,
     SUM(oi.tax_minor) AS taxMinor,SUM(oi.cogs_total_minor) AS grossCogsMinor
     FROM order_items oi JOIN orders o ON o.id=oi.order_id
     WHERE o.organization_id=? AND o.status IN ('completed','partially_returned','returned') AND o.created_at>=? AND o.created_at<?
     AND (?='' OR o.store_id=?)
     GROUP BY oi.variant_id,oi.name_snapshot ORDER BY grossSalesMinor DESC LIMIT 100`)
      .bind(p.organizationId, from, to, storeId, storeId).all<{
        variantId: string | null; name: string; sku: string; unitsSold: number; grossSalesMinor: number; taxMinor: number; grossCogsMinor: number;
      }>(),
    c.env.DB.prepare(`SELECT oi.variant_id AS variantId,
     SUM(CASE WHEN ri.restock=1 THEN ri.cogs_minor ELSE 0 END) AS restockedCogsMinor,
     SUM(ri.amount_minor - ri.tax_minor) AS refundedExclTaxMinor
     FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id
     JOIN order_items oi ON oi.id=ri.order_item_id JOIN orders o ON o.id=rf.order_id
     WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<? AND (?='' OR o.store_id=?)
     GROUP BY oi.variant_id`)
      .bind(p.organizationId, from, to, storeId, storeId).all<{
        variantId: string | null; restockedCogsMinor: number; refundedExclTaxMinor: number;
      }>(),
  ]);
  const refMap = new Map(refRows.results.filter(r => r.variantId).map(r => [r.variantId!, r]));
  return c.json(asData(rows.results.map(r => {
    const ref = r.variantId ? refMap.get(r.variantId) : undefined;
    const grossSalesMinor = Number(r.grossSalesMinor);
    const netExclTax = (grossSalesMinor - Number(r.taxMinor)) - Number(ref?.refundedExclTaxMinor ?? 0);
    const cogsMinor = Math.max(0, Number(r.grossCogsMinor) - Number(ref?.restockedCogsMinor ?? 0));
    const grossProfitMinor = netExclTax - cogsMinor;
    return {
      variantId: r.variantId,
      name: r.name,
      sku: r.sku,
      unitsSold: Number(r.unitsSold),
      quantitySold: Number(r.unitsSold),
      grossSalesMinor,
      grossMinor: grossSalesMinor,
      cogsMinor,
      grossProfitMinor,
      marginBps: calculateMarginBps(netExclTax, cogsMinor),
    };
  })));
});

sales.get('/reports/valuation', async c => {
  const p = requirePermission(c,'reports:read'), storeId = c.req.query('storeId') ?? '', categoryId = c.req.query('categoryId') ?? '';
  const search = (c.req.query('search') ?? '').trim().slice(0, 100);
  const limit = pageLimit(c.req.query('limit'));
  const pattern = '%' + search.replaceAll('%', '\\%').replaceAll('_', '\\_') + '%';
  const [catRows, skuRows] = await Promise.all([
    c.env.DB.prepare(`SELECT p.category_id AS categoryId,COALESCE(c.name,'Uncategorized') AS categoryName,
     COALESCE(SUM(sb.quantity),0) AS units,
     COALESCE(SUM(sb.total_cost_minor),0) AS totalCostMinor,
     COALESCE(SUM(sb.quantity * v.price_minor),0) AS totalRetailMinor
     FROM stock_balances sb
     JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id
     JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
     LEFT JOIN categories c ON c.id=p.category_id AND c.organization_id=p.organization_id
     WHERE sb.organization_id=? AND (?='' OR sb.store_id=?) AND (?='' OR COALESCE(p.category_id,'')=?) AND sb.quantity>0
     GROUP BY p.category_id,c.name ORDER BY totalCostMinor DESC`).bind(p.organizationId, storeId, storeId, categoryId, categoryId).all<{
      categoryId: string | null; categoryName: string; units: number; totalCostMinor: number; totalRetailMinor: number;
    }>(),
    c.env.DB.prepare(`SELECT sb.store_id AS storeId,s.name AS storeName,sb.variant_id AS variantId,
     p.name AS productName,v.name AS variantName,v.sku,p.category_id AS categoryId,c.name AS categoryName,
     sb.quantity AS onHand,sb.avg_cost_minor AS avgCostMinor,sb.total_cost_minor AS totalCostMinor,
     v.price_minor AS priceMinor,(sb.quantity * v.price_minor) AS retailValueMinor
     FROM stock_balances sb
     JOIN stores s ON s.id=sb.store_id AND s.organization_id=sb.organization_id
     JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id
     JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
     LEFT JOIN categories c ON c.id=p.category_id AND c.organization_id=p.organization_id
     WHERE sb.organization_id=? AND (?='' OR sb.store_id=?) AND (?='' OR COALESCE(p.category_id,'')=?) AND sb.quantity>0
     AND (?='' OR p.name LIKE ? ESCAPE '\\' OR v.name LIKE ? ESCAPE '\\' OR COALESCE(v.sku,'') LIKE ? ESCAPE '\\')
     ORDER BY sb.total_cost_minor DESC LIMIT ?`)
      .bind(p.organizationId, storeId, storeId, categoryId, categoryId, search, pattern, pattern, pattern, limit).all<{
        storeId: string; storeName: string; variantId: string; productName: string; variantName: string;
        sku: string | null; categoryId: string | null; categoryName: string | null;
        onHand: number; avgCostMinor: number; totalCostMinor: number; priceMinor: number; retailValueMinor: number;
      }>(),
  ]);
  let totalUnits = 0, totalCostMinor = 0, totalRetailMinor = 0;
  const byCategory = catRows.results.map(r => {
    const units = Number(r.units), cost = Number(r.totalCostMinor), retail = Number(r.totalRetailMinor);
    totalUnits += units; totalCostMinor += cost; totalRetailMinor += retail;
    return { categoryId: r.categoryId, categoryName: r.categoryName, units, totalCostMinor: cost, totalRetailMinor: retail };
  });
  const rows = skuRows.results.map(r => {
    const onHand = Number(r.onHand), totalCost = Number(r.totalCostMinor), retailValue = Number(r.retailValueMinor);
    return {
      ...r,
      onHand,
      avgCostMinor: Number(r.avgCostMinor),
      totalCostMinor: totalCost,
      priceMinor: Number(r.priceMinor),
      retailValueMinor: retailValue,
      potentialProfitMinor: retailValue - totalCost,
      marginBps: calculateMarginBps(retailValue, totalCost),
    };
  });
  return c.json(asData({
    totalUnits,
    totalCostMinor,
    totalRetailMinor,
    potentialProfitMinor: totalRetailMinor - totalCostMinor,
    marginBps: calculateMarginBps(totalRetailMinor, totalCostMinor),
    byCategory,
    rows,
  }));
});

sales.get('/reports/cashiers', async c => {
  const p = requirePermission(c,'reports:read'), storeId = c.req.query('storeId') ?? '';
  const from = Number(c.req.query('from') ?? 0), to = Number(c.req.query('to') ?? now() + 1);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) fail('VALIDATION_ERROR', 'Invalid date range.', 422);
  const rows = await c.env.DB.prepare(`SELECT o.cashier_id AS cashierId,COALESCE(u.email,'unknown') AS cashierEmail,
   COUNT(*) AS orderCount,COALESCE(SUM(o.total_minor),0) AS grossSalesMinor,
   COALESCE(SUM(o.discount_minor),0) AS discountMinor,
   COALESCE((SELECT SUM(rf.amount_minor) FROM refunds rf JOIN orders ro ON ro.id=rf.order_id
    WHERE rf.organization_id=o.organization_id AND rf.actor_id=o.cashier_id AND rf.created_at>=? AND rf.created_at<?
    AND (?='' OR ro.store_id=?)),0) AS refundedMinor
   FROM orders o LEFT JOIN users u ON u.id=o.cashier_id
   WHERE o.organization_id=? AND o.status IN ('completed','partially_returned','returned') AND o.created_at>=? AND o.created_at<?
   AND (?='' OR o.store_id=?)
   GROUP BY o.cashier_id,u.email ORDER BY grossSalesMinor DESC LIMIT 100`)
    .bind(from, to, storeId, storeId, p.organizationId, from, to, storeId, storeId).all<{
      cashierId: string; cashierEmail: string; orderCount: number; grossSalesMinor: number; discountMinor: number; refundedMinor: number;
    }>();
  return c.json(asData(rows.results.map(r => ({
    ...r,
    orderCount: Number(r.orderCount),
    grossSalesMinor: Number(r.grossSalesMinor),
    discountMinor: Number(r.discountMinor),
    refundedMinor: Number(r.refundedMinor),
    netSalesMinor: Number(r.grossSalesMinor) - Number(r.refundedMinor),
  }))));
});

export default sales;

import type { Page, Route } from '@playwright/test';

/**
 * TEST-ONLY stand-in for the PR-A API, installed with page.route(). It enforces the documented contract rules the
 * UI depends on (session, CSRF, idempotency, server-computed totals) so E2E can exercise the REAL live client.
 * It is never shipped in the app bundle.
 */
export const CSRF = 'csrf-test-token';
type Variant = { id: string; productId: string; name: string; sku: string; barcode: string; priceMinor: number; currency: string; taxRateBps: number; trackStock: boolean };
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const GOOD_TOKEN = 'g'.repeat(40);
export type MockOptions = { twoStores?: boolean; wooRejectFirst?: boolean; unverified?: boolean; plan?: { stores: number; registers: number; products: number };
  user?: { id: string; email: string; password: string; name: string }; status501?: boolean; hasOrg?: boolean; /** Registered business with no store yet (what real sign-up produces before onboarding). */ orgOnly?: boolean };
export function createMockApi(opts: MockOptions = {}) {
  const user = opts.user ?? { id: u(900), email: 'owner@example.test', password: 'correct horse battery', name: 'Olive Owner' };
  const s = {
    loggedIn: false,
    org: opts.hasOrg || opts.orgOnly ? { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US', defaultTaxRateBps: 1000 } : null as null | Record<string, unknown>,
    stores: opts.hasOrg ? [{ id: u(10), name: 'Main', active: true }, ...(opts.twoStores ? [{ id: u(11), name: 'Annex', active: true }] : [])] : [] as { id: string; name: string; active: boolean; address?: string }[],
    registers: opts.hasOrg ? [{ id: u(20), storeId: u(10), name: 'Till 1', active: true }] : [] as { id: string; storeId: string; name: string; active: boolean }[],
    products: [] as { id: string; name: string; categoryId: null; active: boolean; variants: Variant[] }[],
    sessions: [] as { id: string; registerId: string; storeId: string; openedAt: string; closedAt?: string; openingCashMinor: number; [k: string]: unknown }[],
    orders: [] as Record<string, unknown>[],
    idem: new Map<string, { hash: string; orderId: string }>(),
    stock: new Map<string, number>(),
    requests: [] as { method: string; path: string; headers: Record<string, string>; body: unknown }[],
    transfers: [] as Record<string, any>[], cashMovements: [] as { sessionId: string; amountMinor: number; reason: string }[],
    woo: { connected: false, rejectedOnce: !!opts.wooRejectFirst, fulfillmentStoreId: null as string | null, lastSyncAt: null as number | null, orders: [] as Record<string, any>[] },
    checkoutCalls: 0, dropNextCheckoutResponse: false, seq: 100,
  };
  if (opts.hasOrg) addProduct('Mock mug', 'MUG-1', '4006381333931', 1000);

  function addProduct(name: string, sku: string, barcode: string, priceMinor: number) {
    const pid = u(500 + s.products.length); const vid = u(600 + s.products.length);
    s.products.push({ id: pid, name, categoryId: null, active: true, variants: [{ id: vid, productId: pid, name: 'Default', sku, barcode, priceMinor, currency: 'USD', taxRateBps: 1000, trackStock: true }] });
    s.stock.set(vid, 20);
  }
  const me = () => ({ data: { user: { id: user.id, email: user.email, name: user.name, emailVerified: !opts.unverified }, organization: s.org, role: 'owner', stores: s.stores, csrfToken: CSRF } });
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const err = (route: Route, status: number, code: string, message: string, details: unknown[] = []) => json(route, status, { error: { code, message, details } });

  async function handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = req.method();
    let body: any = null; try { body = req.postDataJSON(); } catch { /* none */ }
    s.requests.push({ method, path, headers: req.headers(), body });

    if (opts.status501) return err(route, 501, 'NOT_IMPLEMENTED', 'Not implemented');
    if (method === 'POST' && path === '/auth/login') {
      if (body?.email === user.email && body?.password === user.password) { s.loggedIn = true; return json(route, 200, { data: { ok: true } }); }
      return err(route, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (method === 'POST' && path === '/auth/logout') { s.loggedIn = false; return json(route, 204, null); }
    if (method === 'POST' && path === '/auth/forgot-password') return json(route, 202, { data: { sent: true } });
    if (method === 'POST' && path === '/auth/verification/resend') return json(route, 202, { data: { sent: true } });
    if (method === 'POST' && path === '/auth/reset-password') return body?.token === GOOD_TOKEN && body?.newPassword?.length >= 12 ? json(route, 200, { data: { reset: true } }) : err(route, 400, 'INVALID_TOKEN', 'Invalid or expired token');
    if (method === 'POST' && path === '/auth/verify-email') return body?.token === GOOD_TOKEN ? json(route, 200, { data: { verified: true } }) : err(route, 400, 'INVALID_TOKEN', 'Invalid or expired token');
    if (!s.loggedIn) return err(route, 401, 'UNAUTHENTICATED', 'Sign in required');
    if (method !== 'GET' && req.headers()['x-csrf-token'] !== CSRF) return err(route, 403, 'CSRF', 'Missing CSRF token');

    if (path === '/auth/me') return json(route, 200, me());
    if (path === '/organization' && method === 'GET') return json(route, 200, { data: s.org ?? { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US' } });
    if (path === '/organization' && method === 'PATCH') { s.org = { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US', ...(s.org ?? {}), ...body }; return json(route, 200, { data: s.org }); }
    if (path === '/stores' && method === 'GET') return json(route, 200, { data: s.stores, page: { cursor: null } });
    if (path === '/stores' && method === 'POST') { const st = { id: u(10), active: true, ...body }; s.stores.push(st); return json(route, 201, { data: st }); }
    if (path === '/registers' && method === 'GET') return json(route, 200, { data: s.registers, page: { cursor: null } });
    if (path === '/registers' && method === 'POST') { const r = { id: u(20), active: true, ...body }; s.registers.push(r); return json(route, 201, { data: r }); }
    if (path === '/billing/plan') return json(route, 200, { data: { plan: 'free', limits: { stores: 1, registers: 1, products: 500 }, usage: opts.plan ?? { stores: s.stores.length, registers: s.registers.length, products: s.products.length }, providerConnected: false } });
    if (path === '/categories') return json(route, 200, { data: [], page: { cursor: null } });
    if (path === '/products' && method === 'GET') { // two pages to prove cursor handling
      const cursor = url.searchParams.get('cursor');
      const all = s.products; const half = Math.ceil(all.length / 2);
      return json(route, 200, cursor ? { data: all.slice(half), page: { cursor: null } } : { data: all.slice(0, half), page: { cursor: all.length > 1 ? 'page2' : null } });
    }
    if (path === '/variants' && method === 'GET') { // the real Worker serves variants separately from products
      const all = s.products.flatMap((p) => p.variants).filter((v) => (!url.searchParams.get('barcode') || v.barcode === url.searchParams.get('barcode')) && (!url.searchParams.get('sku') || v.sku === url.searchParams.get('sku')) && (!url.searchParams.get('productId') || v.productId === url.searchParams.get('productId')));
      const cursor = url.searchParams.get('cursor'); const half = Math.ceil(all.length / 2);
      return json(route, 200, cursor ? { data: all.slice(half), page: { cursor: null } } : { data: all.slice(0, half), page: { cursor: all.length > 1 ? 'vpage2' : null } });
    }
    if (path === '/catalog/imports' && method === 'POST') { // real contract: client parses CSV, server validates rows
      if (body?.dryRun) return json(route, 200, { data: { valid: true, count: body.rows.length, errors: [] } });
      const created = body.rows.map((r: { name: string; sku: string; barcode?: string; priceMinor: number }) => { addProduct(r.name, r.sku, r.barcode ?? '', r.priceMinor); return { productId: s.products[s.products.length - 1]!.id }; });
      return json(route, 200, { data: { valid: true, created } });
    }
    if (path === '/inventory/transfers' && method === 'GET') return json(route, 200, { data: s.transfers });
    if (path === '/inventory/transfers' && method === 'POST') {
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 422, 'IDEMPOTENCY_REQUIRED', 'Transfer requires matching Idempotency-Key header and body.');
      if ((s.stock.get(body.variantId) ?? 0) < body.quantity) return err(route, 409, 'INSUFFICIENT_STOCK', 'Not enough stock at the source store.');
      const prior = s.transfers.find((t) => t.key === key); if (prior) return json(route, 201, { data: { id: prior.id } });
      const t = { id: u(3000 + s.transfers.length), key, fromStoreId: body.fromStoreId, toStoreId: body.toStoreId, variantId: body.variantId, quantity: body.quantity, status: 'sent', createdAt: Math.floor(Date.now() / 1000), receivedAt: null };
      s.stock.set(body.variantId, (s.stock.get(body.variantId) ?? 0) - body.quantity); s.transfers.unshift(t);
      return json(route, 201, { data: { id: t.id } });
    }
    const rcv = path.match(/^\/inventory\/transfers\/([^/]+)\/receive$/);
    if (rcv && method === 'POST') { const t = s.transfers.find((x) => x.id === rcv[1]); if (!t) return err(route, 404, 'NOT_FOUND', 'Transfer not found.'); if (t.status !== 'sent') return err(route, 409, 'ALREADY_RECEIVED', 'Transfer has already been received.'); t.status = 'received'; t.receivedAt = Math.floor(Date.now() / 1000); return json(route, 200, { data: { id: t.id } }); }
    const cm = path.match(/^\/register-sessions\/([^/]+)\/cash-movements$/);
    if (cm && method === 'POST') {
      const sess = s.sessions.find((x) => x.id === cm[1]); if (!sess || sess.closedAt) return err(route, 409, 'SESSION_CLOSED', 'Session is closed');
      if (!body.amountMinor || String(body.reason ?? '').trim().length < 3) return err(route, 422, 'VALIDATION_ERROR', 'Invalid cash movement');
      s.cashMovements.push({ sessionId: sess.id, amountMinor: body.amountMinor, reason: body.reason }); return json(route, 201, { data: { id: u(4000 + s.cashMovements.length), amountMinor: body.amountMinor, reason: body.reason } });
    }
    if (path === '/integrations/woocommerce/status') return s.woo.connected ? json(route, 200, { data: { id: u(5000), status: 'connected', siteUrl: 'https://shop.example.test', createdAt: 1, pendingWebhookEvents: 0, lastSyncAt: s.woo.lastSyncAt, fieldOwnership: { catalog: 'woocommerce', physicalStock: 'storefront' }, fulfillmentStoreId: s.woo.fulfillmentStoreId } }) : err(route, 404, 'NOT_FOUND', 'No WooCommerce connection');
    if (path === '/integrations/woocommerce/connect' && method === 'POST') {
      if (s.woo.rejectedOnce) { s.woo.rejectedOnce = false; return err(route, 422, 'WOO_REJECTED', 'WooCommerce did not accept the API credentials.'); }
      s.woo.connected = true; s.woo.fulfillmentStoreId = body.fulfillmentStoreId ?? null; return json(route, 201, { data: { id: u(5000), status: 'connected', siteUrl: body.url, createdAt: 1, pendingWebhookEvents: 0, lastSyncAt: null, fieldOwnership: { catalog: 'woocommerce', physicalStock: 'storefront' }, fulfillmentStoreId: s.woo.fulfillmentStoreId } });
    }
    if (path === '/integrations/woocommerce/sync' && method === 'POST') { s.woo.lastSyncAt = Math.floor(Date.now() / 1000); return json(route, 200, { data: { created: 2, updated: 1, skipped: 0, page: body.page, nextPage: body.page === 1 ? 2 : null, warnings: [], stockPolicy: 'Physical store stock is managed only in Storefront; WooCommerce quantities are not written to physical stock.' } }); }
    if (path === '/integrations/woocommerce/sync-orders' && method === 'POST') { s.woo.orders.unshift({ id: u(6000 + s.woo.orders.length), externalOrderId: String(900 + s.woo.orders.length), fulfillmentStoreId: s.woo.fulfillmentStoreId, status: 'processing', currency: 'USD', totalMinor: 4500, stockState: s.woo.fulfillmentStoreId ? 'reserved' : 'not_mapped', createdAt: Math.floor(Date.now() / 1000), updatedAt: 1 }); return json(route, 200, { data: { page: 1, nextPage: null, imported: 1, existing: 0, conflicts: 0, unmapped: 0, warnings: [] } }); }
    if (path === '/integrations/woocommerce/orders') return json(route, 200, { data: s.woo.orders });
    if (path === '/integrations/woocommerce/events') return json(route, 200, { data: [] });
    if (path === '/integrations/woocommerce/push-stock' && method === 'POST') return s.woo.fulfillmentStoreId ? json(route, 200, { data: { attempted: 4, pushed: 3, failed: ['77'], sourceOfTruth: 'storefront' } }) : err(route, 422, 'FULFILLMENT_STORE_REQUIRED', 'Configure a physical inventory location before stock synchronization.');
    if (path === '/inventory') return json(route, 200, { data: [...s.stock].map(([variantId, onHand]) => ({ variantId, storeId: u(10), onHand, lowStockThreshold: 3 })), page: { cursor: null } });
    if (path === '/customers') return json(route, 200, { data: [], page: { cursor: null } });
    if (path === '/register-sessions/open') {
      const sess = { id: u(800 + s.sessions.length), registerId: body.registerId, storeId: u(10), openedAt: new Date().toISOString(), openingCashMinor: body.openingCashMinor };
      s.sessions.push(sess); return json(route, 201, { data: sess });
    }
    if (path === '/register-sessions/active') { const a = s.sessions.find((x) => x.registerId === url.searchParams.get('registerId') && !x.closedAt); return a ? json(route, 200, { data: a }) : err(route, 404, 'NOT_FOUND', 'No active session'); }
    if (/^\/register-sessions\/[^/]+\/close$/.test(path)) { // real contract: { closingCashMinor, notes }; totals come from /summary
      const sess = s.sessions.find((x) => path.includes(x.id))!; sess.closedAt = new Date().toISOString(); sess.closingCashMinor = body.closingCashMinor;
      return json(route, 200, { data: { id: sess.id, closedAt: Math.floor(Date.now() / 1000), closingCashMinor: body.closingCashMinor } });
    }
    if (/^\/register-sessions\/[^/]+\/summary$/.test(path)) {
      const sess = s.sessions.find((x) => path.includes(x.id))!;
      const total = s.orders.reduce((a, o) => a + (o.totalMinor as number), 0);
      const expected = sess.openingCashMinor + total + s.cashMovements.filter((m) => m.sessionId === sess.id).reduce((a, m) => a + m.amountMinor, 0);
      return json(route, 200, { data: { session: { openingCashMinor: sess.openingCashMinor }, expectedCashMinor: expected, cashDifferenceMinor: (sess.closingCashMinor as number) - expected, payments: [{ method: 'cash', transactions: s.orders.length, amountMinor: total }] } });
    }
    if (path === '/checkout' && method === 'POST') {
      s.checkoutCalls += 1;
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header must match the body');
      const hash = JSON.stringify([body.lines, body.tender, body.registerSessionId]);
      const prior = s.idem.get(key);
      const respond = (order: Record<string, unknown>) => (s.dropNextCheckoutResponse ? ((s.dropNextCheckoutResponse = false), route.abort('connectionreset')) : json(route, 200, { data: saleReceiptOf(order) }));
      if (prior) { if (prior.hash !== hash) return err(route, 409, 'DUPLICATE_IDEMPOTENCY_CONFLICT', 'Key reused with a different request'); return respond(s.orders.find((o) => o.id === prior.orderId)!); }
      const sess = s.sessions.find((x) => x.id === body.registerSessionId);
      if (!sess || sess.closedAt) return err(route, 409, 'SESSION_CLOSED', 'Session is closed');
      let sub = 0; let tax = 0; const lines: Record<string, unknown>[] = [];
      for (const l of body.lines) { // SERVER ignores any client price; recompute from the catalog
        const v = s.products.flatMap((p) => p.variants).find((x) => x.id === l.variantId); const p = s.products.find((x) => x.variants.some((vv) => vv.id === l.variantId));
        if (!v || !p) return err(route, 422, 'VALIDATION_ERROR', 'Unknown item');
        if ((s.stock.get(v.id) ?? 0) < l.quantity) return err(route, 409, 'STOCK_CONFLICT', 'Insufficient stock', [{ variantId: v.id, name: p.name, available: s.stock.get(v.id) ?? 0 }]);
        const lineSub = v.priceMinor * l.quantity; const disc = l.discountMinor ?? 0; const t = Math.round((lineSub - disc) * v.taxRateBps / 10000);
        sub += lineSub; tax += t; lines.push({ id: u(900 + lines.length), variantId: v.id, name: p.name, sku: v.sku, quantity: l.quantity, unitPriceMinor: v.priceMinor, discountMinor: disc, taxMinor: t, totalMinor: lineSub - disc + t });
        s.stock.set(v.id, (s.stock.get(v.id) ?? 0) - l.quantity);
      }
      const total = lines.reduce((a, l) => a + (l.totalMinor as number), 0);
      if (body.tender.amountMinor < total) return err(route, 422, 'TENDER_MISMATCH', 'Cash tendered is less than the total');
      s.seq += 1;
      const order = { id: u(1000 + s.seq), number: `ORD-${s.seq}`, storeId: u(10), createdAt: new Date().toISOString(), status: 'completed', currency: 'USD', subtotalMinor: sub, discountMinor: 0, taxMinor: tax, totalMinor: total, lines, payments: [{ id: u(2000 + s.seq), method: body.tender.method, amountMinor: body.tender.amountMinor, changeMinor: body.tender.amountMinor - total, confirmedBy: 'cashier' }] };
      s.orders.unshift(order); s.idem.set(key, { hash, orderId: order.id as string });
      return respond(order);
    }
    if (path === '/orders' && method === 'GET') return json(route, 200, { data: s.orders, page: { cursor: null } });
    const oid = path.match(/^\/orders\/([^/]+)(\/receipt)?$/);
    if (oid) { const o = s.orders.find((x) => x.id === oid[1]); if (!o) return err(route, 404, 'NOT_FOUND', 'Order not found'); return json(route, 200, { data: oid[2] ? receiptOf(o) : o }); }
    if (path === '/reports/summary') return json(route, 200, { data: { currency: 'USD', grossSalesMinor: s.orders.reduce((a, o) => a + (o.totalMinor as number), 0), netSalesMinor: 0, orderCount: s.orders.length, averageOrderMinor: 0, refundsMinor: 0, taxMinor: 0, byTender: [], byDay: [] } });
    return err(route, 404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
  // The real Worker answers POST /checkout with a compact SaleReceipt; the client then fetches /orders/:id/receipt.
  const saleReceiptOf = (o: Record<string, any>) => ({ id: o.id, status: 'completed', currency: o.currency, subtotalMinor: o.subtotalMinor, discountMinor: o.discountMinor, taxMinor: o.taxMinor, totalMinor: o.totalMinor, changeMinor: o.payments[0].changeMinor, storeId: o.storeId, paymentMethod: o.payments[0].method, paymentVerification: 'cashier_attested', createdAt: Math.floor(Date.now() / 1000) });
  const receiptOf = (order: Record<string, unknown>) => ({ order, store: { name: 'Main' }, organization: { name: 'Mock Shop' }, printedAt: new Date().toISOString() });

  return { state: s, install: async (page: Page) => { await page.route('**/api/v1/**', handle); }, addProduct };
}

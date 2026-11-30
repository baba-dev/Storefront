/**
 * ISOLATED DEMO SERVICE. Used only after the user explicitly enters demo mode.
 * It emulates the documented API rules (server-computed totals, stock guard, idempotency, session checks)
 * so every UI flow is demonstrable without a backend. It never talks to the network, never touches
 * Dexie live caches (demo uses its own namespace) and every screen shows an unmistakable DEMO banner.
 */
import { calculateCart, can, type StorefrontRole } from '@storefront/domain';
import { StorefrontApiError } from '../../lib/api';
import type {
  Api, CheckoutBody, Customer, ImportPreview, InventoryItem, InventoryMovement, Me, Order, Organization, Product, Receipt, Register,
  RegisterSession, ReportSummary, ReturnBody, Store, TeamMember, TenderMethod, Transfer, Variant, WooEvent, WooStatus, CashMovement, Supplier, PurchaseOrderDetail, PurchaseOrderSummary,
} from '../types';
import { DEMO_IDS, demoCategories, demoCustomers, demoOrg, demoProducts, demoRegisters, demoStores, demoTeam, seedInventory } from './seed';

type DB = {
  org: Organization; stores: Store[]; registers: Register[]; team: TeamMember[]; categories: typeof demoCategories; products: Product[];
  inventory: InventoryItem[]; movements: InventoryMovement[]; sessions: RegisterSession[]; orders: Order[]; customers: Customer[];
  idem: Record<string, { hash: string; orderId: string }>; seq: number; role: StorefrontRole; woo: { connected: boolean; siteUrl?: string; lastSyncAt?: string | null };
  imports: Record<string, { csv: string }>; transfers?: Transfer[]; cashMovements?: Record<string, number>; cashMovementEntries?: Record<string,CashMovement[]>; suppliers?: Supplier[]; purchaseOrders?: PurchaseOrderDetail[]; receipts?: Record<string, string>;
};
const KEY = 'storefront-demo-db-v1';
export { DEMO_FLAG_KEY } from './flag';

const uid = () => crypto.randomUUID();
const fail = (status: number, code: string, message: string, details: unknown = []): never => { throw new StorefrontApiError(code, message, status, details); };

function fresh(): DB {
  return {
    org: structuredClone(demoOrg), stores: structuredClone(demoStores), registers: structuredClone(demoRegisters), team: structuredClone(demoTeam),
    categories: structuredClone(demoCategories), products: structuredClone(demoProducts), inventory: seedInventory(), movements: [], sessions: [], orders: [],
    customers: structuredClone(demoCustomers), idem: {}, seq: 1000, role: 'owner', woo: { connected: false }, imports: {},
  };
}
let db: DB = load();
function load(): DB {
  try { const raw = sessionStorage.getItem(KEY); if (raw) return JSON.parse(raw) as DB; } catch { /* ignore */ }
  return fresh();
}
const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(db)); } catch { /* quota: demo state is best effort */ } };

let fault: 'outage' | 'lose-response' | null = null;
export const demoControls = {
  setRole(role: StorefrontRole) { db.role = role; save(); },
  getRole: () => db.role,
  setOutage(on: boolean) { fault = on ? 'outage' : null; },
  isOutage: () => fault === 'outage',
  /** The server commits the NEXT checkout but the response never arrives (tests idempotent recovery). */
  loseNextCheckoutResponse() { fault = 'lose-response'; },
  /** Simulates another register selling units, to demonstrate STOCK_CONFLICT handling. */
  sellOutside(variantId: string, quantity: number) {
    const row = db.inventory.find((i) => i.variantId === variantId && i.storeId === DEMO_IDS.storeMain);
    if (row) { row.onHand = Math.max(0, row.onHand - quantity); save(); }
  },
  firstSingleUnitVariant: () => db.inventory.find((i) => i.storeId === DEMO_IDS.storeMain && i.onHand === 1)?.variantId ?? null,
  reset() { db = fresh(); save(); },
};

/** Simulate network dependence so offline/outage UX is testable in demo. */
async function gate(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Unable to reach Storefront. Your connection may be offline.', 0);
  if (fault === 'outage') throw new StorefrontApiError('SERVICE_UNAVAILABLE', 'Demo outage simulation', 503);
  await new Promise((r) => setTimeout(r, 40));
}
async function run<T>(fn: () => T, perm?: Parameters<typeof can>[1]): Promise<T> {
  await gate();
  if (perm && !can(db.role, perm)) fail(403, 'FORBIDDEN', 'Your role does not allow this action.');
  const result = fn();
  save();
  if (fault === 'lose-response' && perm === 'sales:create') { fault = null; throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Response lost (demo simulation)', 0); }
  return structuredClone(result);
}

const allVariants = () => db.products.flatMap((p) => p.variants.map((v) => ({ p, v })));
const findVariant = (idv: string) => allVariants().find((x) => x.v.id === idv);
const dayStart = (d: string) => new Date(`${d}T00:00:00.000Z`).getTime();

function stock(storeId: string, variantId: string): InventoryItem {
  let row = db.inventory.find((i) => i.storeId === storeId && i.variantId === variantId);
  if (!row) { row = { storeId, variantId, onHand: 0, lowStockThreshold: 5 }; db.inventory.push(row); }
  return row;
}
function move(storeId: string, variantId: string, delta: number, reason: string, reference?: string, note?: string) {
  stock(storeId, variantId).onHand += delta;
  db.movements.unshift({ id: uid(), variantId, storeId, delta, reason, note: note ?? null, reference: reference ?? null, actor: 'Demo user', createdAt: new Date().toISOString() });
}

function toReceipt(order: Order): Receipt {
  const store = db.stores.find((s) => s.id === order.storeId);
  return { order, store: { name: store?.name ?? 'Store', address: store?.address }, organization: { name: db.org.name, receiptHeader: db.org.receiptHeader, receiptFooter: db.org.receiptFooter }, printedAt: new Date().toISOString() };
}
const meOf = (): Me => ({
  user: { id: DEMO_IDS.user, email: 'demo@demo.invalid', name: db.role === 'owner' ? 'Demo Owner' : db.role === 'manager' ? 'Demo Manager' : db.role === 'cashier' ? 'Demo Cashier' : 'Demo Inventory clerk', emailVerified: true },
  organization: db.org, role: db.role, stores: db.stores, csrfToken: 'demo-csrf',
});

export const demoApi: Api = {
  mode: 'demo',
  me: () => run(meOf),
  login: () => run(meOf),
  register: () => run(meOf),
  logout: async () => undefined,
  requestPasswordReset: () => run(() => undefined),
  resetPassword: () => run(() => undefined),
  verifyEmail: () => run(() => undefined),
  resendVerification: () => run(() => undefined),
  getPlan: () => run(() => ({ plan: 'free' as const, limits: { stores: 2, registers: 3, products: 500 }, usage: { stores: db.stores.length, registers: db.registers.length, products: db.products.length }, providerConnected: false }), 'billing:manage'),
  getOrganization: () => run(() => db.org),
  updateOrganization: (body) => run(() => { db.org = { ...db.org, ...body }; return db.org; }, 'members:manage'),
  listStores: () => run(() => db.stores),
  createStore: (body) => run(() => { const s: Store = { id: uid(), active: true, ...body }; db.stores.push(s); return s; }, 'members:manage'),
  updateStore: (idv, body) => run(() => { const s = db.stores.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Store not found'); Object.assign(s, body); return s; }, 'members:manage'),
  listRegisters: () => run(() => db.registers),
  createRegister: (body) => run(() => { const r: Register = { id: uid(), active: true, ...body }; db.registers.push(r); return r; }, 'members:manage'),
  listTeam: () => run(() => db.team, 'members:manage'),
  inviteMember: (body) => run(() => { const m: TeamMember = { id: uid(), name: body.email.split('@')[0] ?? body.email, email: body.email, role: body.role, status: 'invited', storeIds: body.storeIds }; db.team.push(m); return m; }, 'members:manage'),
  updateMember: (idv, body) => run(() => { const m = db.team.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Member not found'); Object.assign(m, body); return m; }, 'members:manage'),
  listCategories: () => run(() => db.categories),
  createCategory: (name) => run(() => { const c = { id: uid(), name }; db.categories.push(c); return c; }, 'catalog:write'),
  listAllProducts: (params) => run(() => db.products.filter((p) => (!params?.categoryId || p.categoryId === params.categoryId) && (!params?.search || p.name.toLowerCase().includes(params.search.toLowerCase()))), 'catalog:read'),
  getProduct: (idv) => run(() => db.products.find((p) => p.id === idv) ?? fail(404, 'NOT_FOUND', 'Product not found'), 'catalog:read'),
  createProduct: (body) => run(() => {
    if (!body.name.trim()) fail(422, 'VALIDATION_ERROR', 'Name is required', [{ path: ['name'], message: 'Name is required' }]);
    const pid = uid();
    const product: Product = { id: pid, name: body.name.trim(), categoryId: body.categoryId ?? null, description: body.description, imageUrl: null, active: true, variants: body.variants.map((x) => ({ ...x, id: uid(), productId: pid })) };
    const dup = product.variants.find((nv) => allVariants().some(({ v: ov }) => ov.sku === nv.sku));
    if (dup) fail(409, 'DUPLICATE_SKU', `SKU ${dup.sku} already exists`, [{ path: ['variants', 'sku'], message: 'SKU already exists' }]);
    db.products.unshift(product);
    return product;
  }, 'catalog:write'),
  updateProduct: (idv, body) => run(() => { const p = db.products.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Product not found'); Object.assign(p, body); return p; }, 'catalog:write'),
  createVariant: (body) => run(() => {
    const p = db.products.find((x) => x.id === body.productId) ?? fail(404, 'NOT_FOUND', 'Product not found');
    if (allVariants().some(({ v }) => v.sku === body.sku)) fail(409, 'DUPLICATE_SKU', `SKU ${body.sku} already exists`, [{ path: ['sku'], message: 'SKU already exists' }]);
    const { productId: _ignored, ...rest } = body; void _ignored;
    const v: Variant = { ...rest, id: uid(), productId: p.id }; p.variants.push(v); return v;
  }, 'catalog:write'),
  updateVariant: (idv, body) => run(() => { const hit = findVariant(idv) ?? fail(404, 'NOT_FOUND', 'Variant not found'); Object.assign(hit.v, body); return hit.v as Variant; }, 'catalog:write'),
  findVariantByCode: (code) => run(() => allVariants().find(({ v }) => v.barcode === code || v.sku === code)?.v ?? null, 'catalog:read'),
  previewImport: (csv) => run(() => {
    const importId = uid(); db.imports[importId] = { csv };
    const lines = csv.split(/\r?\n/).filter((l) => l.trim());
    const header = (lines.shift() ?? '').split(',').map((h) => h.trim().toLowerCase());
    const col = (row: string[], name: string) => row[header.indexOf(name)]?.trim() ?? '';
    const rows: ImportPreview['rows'] = lines.map((line, i) => {
      const cells = line.split(',');
      const messages: string[] = [];
      const price = Number(col(cells, 'price'));
      if (!col(cells, 'name')) messages.push('Name is required');
      if (!Number.isFinite(price) || price < 0) messages.push('Price must be a number');
      const sku = col(cells, 'sku');
      if (sku && allVariants().some(({ v }) => v.sku === sku)) messages.push('SKU already exists');
      return { row: i + 2, name: col(cells, 'name'), sku, status: messages.length ? 'error' as const : 'valid' as const, messages };
    });
    return { importId, rows, validCount: rows.filter((r) => r.status === 'valid').length, errorCount: rows.filter((r) => r.status === 'error').length };
  }, 'catalog:write'),
  commitImport: (importId) => run(() => {
    const entry = db.imports[importId] ?? fail(404, 'NOT_FOUND', 'Import not found');
    const lines = entry.csv.split(/\r?\n/).filter((l) => l.trim());
    const header = (lines.shift() ?? '').split(',').map((h) => h.trim().toLowerCase());
    let created = 0;
    for (const line of lines) {
      const cells = line.split(',').map((c) => c.trim());
      const get = (n: string) => cells[header.indexOf(n)] ?? '';
      const price = Number(get('price'));
      if (!get('name') || !Number.isFinite(price) || (get('sku') && allVariants().some(({ v }) => v.sku === get('sku')))) continue;
      const pid = uid();
      db.products.push({ id: pid, name: get('name'), categoryId: null, imageUrl: null, active: true, variants: [{ id: uid(), productId: pid, name: 'Default', sku: get('sku') || `IMP-${created + 1}`, barcode: get('barcode') || null, priceMinor: Math.round(price * 100), currency: db.org.currency, taxRateBps: db.org.defaultTaxRateBps ?? 0, trackStock: true }] });
      created += 1;
    }
    delete db.imports[importId];
    return { created };
  }, 'catalog:write'),
  listInventory: (storeId) => run(() => db.inventory.filter((i) => i.storeId === storeId), 'inventory:read'),
  listMovements: (storeId, variantId) => run(() => db.movements.filter((m) => m.storeId === storeId && (!variantId || m.variantId === variantId)), 'inventory:read'),
  adjustInventory: (body, key) => run(() => {
    const prior = db.idem[`adj:${key}`];
    if (prior) return stock(body.storeId, body.variantId);
    if (body.delta === 0) fail(422, 'VALIDATION_ERROR', 'Adjustment cannot be zero', [{ path: ['delta'], message: 'Enter a non-zero quantity' }]);
    if (stock(body.storeId, body.variantId).onHand + body.delta < 0) fail(409, 'STOCK_CONFLICT', 'Stock cannot go negative');
    move(body.storeId, body.variantId, body.delta, body.reason, undefined, body.note);
    db.idem[`adj:${key}`] = { hash: '', orderId: '' };
    return stock(body.storeId, body.variantId);
  }, 'inventory:write'),
  createTransfer: (body, key) => run(() => {
    db.transfers ??= [];
    const prior = db.idem[`xfer:${key}`];
    if (prior) return db.transfers.find((t) => t.id === prior.orderId)!;
    if (body.fromStoreId === body.toStoreId) fail(422, 'VALIDATION_ERROR', 'Choose two different stores');
    for (const l of body.lines) if (stock(body.fromStoreId, l.variantId).onHand < l.quantity) fail(409, 'STOCK_CONFLICT', 'Not enough stock at the source store');
    const t: Transfer = { id: uid(), fromStoreId: body.fromStoreId, toStoreId: body.toStoreId, status: 'in_transit', lines: body.lines, createdAt: new Date().toISOString() };
    for (const l of body.lines) move(body.fromStoreId, l.variantId, -l.quantity, 'transfer_out', t.id.slice(0, 8));
    db.transfers.unshift(t); db.idem[`xfer:${key}`] = { hash: '', orderId: t.id };
    return t;
  }, 'inventory:write'),
  receiveTransfer: (idv) => run(() => {
    const t = db.transfers?.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Transfer not found');
    if (t.status === 'received') return t;
    for (const l of t.lines) move(t.toStoreId, l.variantId, l.quantity, 'transfer_in', t.id.slice(0, 8));
    t.status = 'received'; return t;
  }, 'inventory:write'),
  openSession: (body) => run(() => {
    const reg = db.registers.find((r) => r.id === body.registerId) ?? fail(404, 'NOT_FOUND', 'Register not found');
    if (db.sessions.some((s) => s.registerId === reg.id && !s.closedAt)) fail(409, 'SESSION_ALREADY_OPEN', 'This register already has an open session');
    const s: RegisterSession = { id: uid(), registerId: reg.id, storeId: reg.storeId, openedAt: new Date().toISOString(), openingCashMinor: body.openingCashMinor };
    db.sessions.push(s);
    return s;
  }, 'register:open'),
  activeSession: (registerId) => run(() => db.sessions.find((s) => s.registerId === registerId && !s.closedAt) ?? null),
  closeSession: (idv, body) => run(() => {
    const s = db.sessions.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Session not found');
    const old=demoCloseKeys.get(idv);
    const hash=JSON.stringify({countedCashMinor:body.countedCashMinor,notes:body.notes??null});
    if(s.closedAt){
      if(body.idempotencyKey&&old?.key===body.idempotencyKey){
        if(old.hash!==hash)fail(409,'DUPLICATE_IDEMPOTENCY_CONFLICT','This close reference has different values.');
        return s;
      }
      fail(409, 'SESSION_CLOSED', 'Session already closed');
    }
    const orders = db.orders.filter((o) => o.registerSessionId === s.id);
    const cashIn = orders.flatMap((o) => o.payments).filter((p) => p.method === 'cash').reduce((a, p) => a + p.amountMinor - (p.changeMinor ?? 0), 0);
    const byTender = (['cash', 'external_card', 'manual_upi'] as TenderMethod[]).map((method) => ({ method, amountMinor: orders.flatMap((o) => o.payments).filter((p) => p.method === method).reduce((a, p) => a + p.amountMinor - (p.changeMinor ?? 0), 0) }));
    s.closedAt = new Date().toISOString(); s.countedCashMinor = body.countedCashMinor; s.expectedCashMinor = s.openingCashMinor + cashIn + (db.cashMovements?.[s.id] ?? 0); s.varianceMinor = body.countedCashMinor - s.expectedCashMinor;
    const movementTotal=db.cashMovements?.[s.id]??0;
    s.summary = { orderCount: orders.length, totalMinor: orders.reduce((a, o) => a + o.totalMinor, 0), byTender,
      cashSalesMinor:cashIn,cashInMinor:Math.max(0,movementTotal),cashOutMinor:Math.max(0,-movementTotal),
      cashRefundMinor:0,cashMovementCount:movementTotal===0?0:1,closeAuditCount:1,cashSnapshotDriftMinor:0 };
    if(body.idempotencyKey)demoCloseKeys.set(idv,{key:body.idempotencyKey,hash});
    return s;
  }, 'register:close'),
  checkout: (body: CheckoutBody) => run(() => {
    const hash = JSON.stringify({ l: body.lines, t: body.tender, s: body.registerSessionId, c: body.customerId ?? null });
    const prior = db.idem[body.idempotencyKey];
    if (prior) {
      if (prior.hash !== hash) fail(409, 'DUPLICATE_IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different request.');
      return toReceipt(db.orders.find((o) => o.id === prior.orderId)!);
    }
    const session = db.sessions.find((s) => s.id === body.registerSessionId) ?? fail(409, 'SESSION_CLOSED', 'No such open register session');
    if (session.closedAt) fail(409, 'SESSION_CLOSED', 'Register session is closed');
    const priced = body.lines.map((l) => {
      const hit = findVariant(l.variantId) ?? fail(422, 'VALIDATION_ERROR', 'Unknown item');
      const gross = hit.v.priceMinor * l.quantity;
      if ((l.discountMinor ?? 0) > gross) fail(422, 'VALIDATION_ERROR', 'Discount exceeds line total');
      if ((l.discountMinor ?? 0) > gross * 0.2 && !can(db.role, 'sales:refund')) fail(403, 'MANAGER_APPROVAL_REQUIRED', 'Discounts above 20% need a manager.');
      return { hit, l };
    });
    const conflicts = priced.filter(({ hit, l }) => hit.v.trackStock && !hit.v.allowBackorder && stock(session.storeId, hit.v.id).onHand < l.quantity);
    if (conflicts.length) fail(409, 'STOCK_CONFLICT', 'Insufficient stock', conflicts.map(({ hit }) => ({ variantId: hit.v.id, name: hit.p.name, available: stock(session.storeId, hit.v.id).onHand })));
    const lines = priced.map(({ hit, l }) => {
      const calc = calculateCart([{ variantId: hit.v.id, quantity: l.quantity, unitPriceMinor: hit.v.priceMinor, discountMinor: l.discountMinor, taxRateBps: hit.v.taxRateBps }]);
      return { id: uid(), variantId: hit.v.id, name: hit.v.name === 'Default' ? hit.p.name : `${hit.p.name} — ${hit.v.name}`, sku: hit.v.sku, quantity: l.quantity, unitPriceMinor: hit.v.priceMinor, discountMinor: calc.discountMinor, taxMinor: calc.taxMinor, totalMinor: calc.totalMinor, returnedQuantity: 0 };
    });
    const totals = lines.reduce((a, l) => ({ sub: a.sub + l.unitPriceMinor * l.quantity, disc: a.disc + l.discountMinor, tax: a.tax + l.taxMinor, tot: a.tot + l.totalMinor }), { sub: 0, disc: 0, tax: 0, tot: 0 });
    const m = body.tender.method;
    if (m === 'cash' ? body.tender.amountMinor < totals.tot : body.tender.amountMinor !== totals.tot) fail(422, 'TENDER_MISMATCH', m === 'cash' ? 'Cash tendered is less than the total.' : 'Amount must equal the order total.', [{ path: ['tender', 'amountMinor'], message: 'Does not match the server total' }]);
    db.seq += 1;
    const order: Order = {
      id: uid(), number: `DEMO-${db.seq}`, storeId: session.storeId, registerSessionId: session.id, createdAt: new Date().toISOString(), status: 'completed', currency: db.org.currency,
      subtotalMinor: totals.sub, discountMinor: totals.disc, taxMinor: totals.tax, totalMinor: totals.tot, customerId: body.customerId ?? null,
      customerName: db.customers.find((c) => c.id === body.customerId)?.name ?? null, cashier: 'Demo user', lines,
      payments: [{ id: uid(), method: m, amountMinor: body.tender.amountMinor, changeMinor: m === 'cash' ? body.tender.amountMinor - totals.tot : 0, confirmedBy: 'cashier' }],
    };
    for (const l of lines) { const hit = findVariant(l.variantId)!; if (hit.v.trackStock) move(session.storeId, l.variantId, -l.quantity, 'sale', order.number); }
    db.orders.unshift(order);
    db.idem[body.idempotencyKey] = { hash, orderId: order.id };
    return toReceipt(order);
  }, 'sales:create'),
  listOrders: (p) => run(() => db.orders.filter((o) => o.storeId === p.storeId && (!p.from || new Date(o.createdAt).getTime() >= dayStart(p.from)) && (!p.to || new Date(o.createdAt).getTime() < dayStart(p.to) + 86_400_000)), 'sales:read'),
  getOrder: (idv) => run(() => db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found'), 'sales:read'),
  getReceipt: (idv) => run(() => toReceipt(db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found')), 'sales:read'),
  returnOrder: (idv, body: ReturnBody) => run(() => {
    const order = db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found');
    const key = `ret:${body.idempotencyKey}`;
    if (db.idem[key]) return order;
    for (const rl of body.lines) {
      const line = order.lines.find((l) => l.id === rl.orderLineId) ?? fail(422, 'VALIDATION_ERROR', 'Unknown line');
      if (rl.quantity <= 0 || rl.quantity > line.quantity - (line.returnedQuantity ?? 0)) fail(422, 'RETURN_EXCEEDS_SOLD', 'Return quantity exceeds what was sold.', [{ path: ['lines'], message: 'Too many units' }]);
    }
    let refund = 0;
    for (const rl of body.lines) {
      const line = order.lines.find((l) => l.id === rl.orderLineId)!;
      line.returnedQuantity = (line.returnedQuantity ?? 0) + rl.quantity;
      refund += Math.round(line.totalMinor * rl.quantity / line.quantity);
      if (body.restock) move(order.storeId, line.variantId, rl.quantity, 'return', order.number);
    }
    order.status = order.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity) ? 'returned' : 'partially_returned';
    order.payments.push({ id: uid(), method: body.refundTender, amountMinor: -refund, confirmedBy: 'cashier' });
    db.idem[key] = { hash: '', orderId: order.id };
    return order;
  }, 'sales:refund'),
  reportSummary: (p) => run(() => {
    const inRange = db.orders.filter((o) => o.storeId === p.storeId && new Date(o.createdAt).getTime() >= dayStart(p.from) && new Date(o.createdAt).getTime() < dayStart(p.to) + 86_400_000);
    const gross = inRange.reduce((a, o) => a + o.totalMinor, 0);
    const refunds = inRange.flatMap((o) => o.payments).filter((x) => x.amountMinor < 0).reduce((a, x) => a - x.amountMinor, 0);
    const byDayMap = new Map<string, number>();
    for (const o of inRange) { const d = o.createdAt.slice(0, 10); byDayMap.set(d, (byDayMap.get(d) ?? 0) + o.totalMinor); }
    const tenders: TenderMethod[] = ['cash', 'external_card', 'manual_upi'];
    return {
      currency: db.org.currency, grossSalesMinor: gross, netSalesMinor: gross - refunds, orderCount: inRange.length, averageOrderMinor: inRange.length ? Math.round(gross / inRange.length) : 0, refundsMinor: refunds,
      taxMinor: inRange.reduce((a, o) => a + o.taxMinor, 0),
      byTender: tenders.map((method) => { const ps = inRange.flatMap((o) => o.payments).filter((x) => x.method === method && x.amountMinor > 0); return { method, amountMinor: ps.reduce((a, x) => a + x.amountMinor - (x.changeMinor ?? 0), 0), count: ps.length }; }),
      byDay: [...byDayMap.entries()].sort().map(([date, amountMinor]) => ({ date, amountMinor })),
    } satisfies ReportSummary;
  }, 'reports:read'),
  reportProducts: (p) => run(() => {
    const map = new Map<string, { variantId: string; name: string; sku: string; quantity: number; revenueMinor: number }>();
    for (const o of db.orders.filter((x) => x.storeId === p.storeId)) for (const l of o.lines) {
      const cur = map.get(l.variantId) ?? { variantId: l.variantId, name: l.name, sku: l.sku, quantity: 0, revenueMinor: 0 };
      cur.quantity += l.quantity; cur.revenueMinor += l.totalMinor; map.set(l.variantId, cur);
    }
    return [...map.values()].sort((a, b) => b.revenueMinor - a.revenueMinor);
  }, 'reports:read'),
  listCustomers: (search) => run(() => db.customers.filter((c) => !search || `${c.name} ${c.email ?? ''} ${c.phone ?? ''}`.toLowerCase().includes(search.toLowerCase())).map((c) => {
    const os = db.orders.filter((o) => o.customerId === c.id); return { ...c, orderCount: os.length, lifetimeMinor: os.reduce((a, o) => a + o.totalMinor, 0) };
  })),
  getCustomer: (idv) => run(() => { const c = db.customers.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Customer not found'); const os = db.orders.filter((o) => o.customerId === c.id); return { ...c, orderCount: os.length, lifetimeMinor: os.reduce((a, o) => a + o.totalMinor, 0) }; }),
  createCustomer: (body) => run(() => { if (!body.name.trim()) fail(422, 'VALIDATION_ERROR', 'Name is required', [{ path: ['name'], message: 'Name is required' }]); const c: Customer = { id: uid(), createdAt: new Date().toISOString(), ...body }; db.customers.unshift(c); return c; }),
  updateCustomer: (idv, body) => run(() => { const c = db.customers.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Customer not found'); Object.assign(c, body); return c; }),
  wooStatus: () => run((): WooStatus => ({ ...db.woo, pendingOutbox: 0, lastError: null, fieldOwnership: db.woo.connected ? { price: 'storefront', stock: 'storefront', catalog: 'storefront' } : undefined }), 'integrations:manage'),
  wooConnect: (body) => run((): WooStatus => { if (!/^https:\/\//.test(body.siteUrl)) fail(422, 'VALIDATION_ERROR', 'Site URL must start with https://', [{ path: ['siteUrl'], message: 'Use an https:// URL' }]); db.woo = { connected: true, siteUrl: body.siteUrl, lastSyncAt: null }; return { ...db.woo }; }, 'integrations:manage'),
  wooSync: () => run(() => { if (!db.woo.connected) fail(409, 'NOT_CONNECTED', 'Connect a store first'); db.woo.lastSyncAt = new Date().toISOString(); }, 'integrations:manage'),
  uploadProductImage: (productId, file) => new Promise<Product>((resolve, reject) => {
    // Demo images live in sessionStorage, so they are capped small; the live API allows 2 MB.
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return reject(new StorefrontApiError('INVALID_MEDIA_TYPE', 'Use a PNG, JPEG or WebP image.', 422));
    if (file.size > 150 * 1024) return reject(new StorefrontApiError('FILE_TOO_LARGE', 'Demo photos are limited to 150 KB (the live limit is 2 MB).', 422));
    const reader = new FileReader();
    reader.onerror = () => reject(new StorefrontApiError('READ_FAILED', 'Could not read that file.', 422));
    reader.onload = () => { run(() => { const p = db.products.find((x) => x.id === productId) ?? fail(404, 'NOT_FOUND', 'Product not found'); p.imageUrl = String(reader.result); return p; }, 'catalog:write').then(resolve, reject); };
    reader.readAsDataURL(file);
  }),
  removeProductImage: (productId) => run(() => { const p = db.products.find((x) => x.id === productId) ?? fail(404, 'NOT_FOUND', 'Product not found'); p.imageUrl = null; return p; }, 'catalog:write'),
  listSuppliers: () => run(() => db.suppliers ?? [], 'purchasing:read'),
  createSupplier: (body) => run(() => {
    if (body.name.trim().length < 2) fail(422, 'VALIDATION_ERROR', 'Name must be at least 2 characters.', [{ path: ['name'], message: 'Name must be at least 2 characters.' }]);
    db.suppliers ??= []; const x: Supplier = { id: uid(), name: body.name.trim(), email: body.email ?? null, phone: body.phone ?? null, createdAt: new Date().toISOString() }; db.suppliers.push(x); return x;
  }, 'inventory:write'),
  updateSupplier: (id, body) => run(() => { const x = (db.suppliers ?? []).find((y) => y.id === id) ?? fail(404, 'NOT_FOUND', 'Supplier not found.'); Object.assign(x, body); return x; }, 'inventory:write'),
  listPurchaseOrders: () => run((): PurchaseOrderSummary[] => (db.purchaseOrders ?? []).map((po) => ({ id: po.id, storeId: po.storeId, supplierId: po.supplierId, supplierName: (db.suppliers ?? []).find((s) => s.id === po.supplierId)?.name ?? 'Supplier', status: po.status, createdAt: po.createdAt })), 'purchasing:read'),
  getPurchaseOrder: (id) => run(() => (db.purchaseOrders ?? []).find((p) => p.id === id) ?? fail(404, 'NOT_FOUND', 'Purchase order not found.'), 'purchasing:read'),
  createPurchaseOrder: (body) => run(() => {
    if (!(db.suppliers ?? []).some((s) => s.id === body.supplierId) || !db.stores.some((s) => s.id === body.storeId)) fail(404, 'NOT_FOUND', 'Store or supplier not found.');
    if (new Set(body.items.map((i) => i.variantId)).size !== body.items.length) fail(422, 'DUPLICATE_VARIANT', 'Duplicate purchase-order item.');
    db.purchaseOrders ??= [];
    const po: PurchaseOrderDetail = { id: uid(), storeId: body.storeId, supplierId: body.supplierId, status: 'ordered', createdAt: new Date().toISOString(), items: body.items.map((i) => ({ id: uid(), variantId: i.variantId, name: findVariant(i.variantId)?.p.name ?? 'Item', quantity: i.quantity, receivedQuantity: 0, unitCostMinor: i.unitCostMinor })) };
    db.purchaseOrders.unshift(po); return po;
  }, 'inventory:write'),
  receivePurchaseOrder: (id, body, key) => run(() => {
    db.receipts ??= {};
    if (db.receipts[key]) return;
    const po = (db.purchaseOrders ?? []).find((p) => p.id === id) ?? fail(404, 'NOT_FOUND', 'Purchase order not found.');
    if (!['ordered', 'partial'].includes(po.status)) fail(409, 'INVALID_PURCHASE_STATE', 'Purchase order cannot receive items.');
    for (const r of body.items) { const l = po.items.find((i) => i.id === r.itemId) ?? fail(404, 'NOT_FOUND', 'Purchase-order line not found.'); if (l.receivedQuantity + r.quantity > l.quantity) fail(409, 'PURCHASE_OVER_RECEIPT', 'Receipt exceeds remaining ordered quantity.'); }
    for (const r of body.items) { const l = po.items.find((i) => i.id === r.itemId)!; l.receivedQuantity += r.quantity; move(po.storeId, l.variantId, r.quantity, 'purchase_receipt', po.id.slice(0, 8)); }
    po.status = po.items.every((i) => i.receivedQuantity >= i.quantity) ? 'received' : 'partial';
    db.receipts[key] = po.id;
  }, 'inventory:write'),
  listTransfers: () => run(() => db.transfers ?? [], 'inventory:read'),
  listCashMovements: (sessionId,cursor) => run(() => {
    const entries=[...(db.cashMovementEntries?.[sessionId]??[])].reverse()
      .sort((a,b)=>(b.createdAt??0)-(a.createdAt??0)||b.id.localeCompare(a.id));
    const idx=cursor?entries.findIndex(x=>x.id===cursor):-1;
    const begin=cursor?idx<0?entries.length:idx+1:0;
    const page=entries.slice(begin,begin+30);
    return {data:page,page:{cursor:begin+30<entries.length?page.at(-1)?.id??null:null}};
  },'register:close'),
  addCashMovement: (sessionId, body) => run((): CashMovement => {
    const key='cash:'+body.idempotencyKey;
    const normalized={sessionId,amountMinor:body.amountMinor,reason:body.reason.trim()};
    const hash=JSON.stringify(normalized);
    const earlier=demoCashKeys.get(key);
    if(earlier){
      if(earlier.hash!==hash)fail(409,'DUPLICATE_IDEMPOTENCY_CONFLICT','This reference was already used for a different cash movement.');
      return earlier.receipt;
    }
    const s = db.sessions.find((x) => x.id === sessionId && !x.closedAt) ?? fail(409, 'SESSION_CLOSED', 'No open register session');
    if (body.amountMinor === 0 || body.reason.trim().length < 3) fail(422, 'VALIDATION_ERROR', 'Enter a non-zero amount and a reason.', [{ path: ['reason'], message: 'Reason is required' }]);
    db.cashMovements ??= {};
    const available=s.openingCashMinor+(db.cashMovements[s.id]??0)+db.orders.filter(o=>o.registerSessionId===s.id)
      .flatMap(o=>o.payments).filter(p=>p.method==='cash')
      .reduce((a,p)=>a+p.amountMinor-(p.changeMinor??0),0);
    if(body.amountMinor<0&&available+body.amountMinor<0)
      fail(409,'INSUFFICIENT_DRAWER_CASH','Cannot withdraw more than the recorded drawer balance.');
    db.cashMovements[s.id] = (db.cashMovements[s.id] ?? 0) + body.amountMinor;
    const receipt={ id: uid(), amountMinor: body.amountMinor, reason: body.reason.trim(), createdAt:Math.floor(Date.now()/1000) };
    db.cashMovementEntries??={};(db.cashMovementEntries[sessionId]??=[]).push(receipt);
    demoCashKeys.set(key,{hash,receipt});
    return receipt;
  }, 'register:close'),
  wooEvents: () => run((): WooEvent[] => (db.woo.lastSyncAt ? [{ id: uid(), type: 'demo.sync', status: 'ok', at: db.woo.lastSyncAt, message: 'Demo sync (no real WooCommerce store)', attempts: 1 }] : []), 'integrations:manage'),
};
// Demo-only replay ledger; never shared with live Worker state.
const demoCashKeys=new Map<string,{hash:string;receipt:CashMovement}>();
const demoCloseKeys=new Map<string,{key:string;hash:string}>();
export const demoRegistersList = () => db.registers;

// Demo-only simulation hooks (never present in live mode: this module is only loaded after explicit demo opt-in).
if (typeof window !== 'undefined') (window as unknown as { __storefrontDemo?: typeof demoControls }).__storefrontDemo = demoControls;

/**
 * ISOLATED DEMO SERVICE. Used only after the user explicitly enters demo mode.
 * It emulates the documented API rules (server-computed totals, stock guard, idempotency, session checks)
 * so every UI flow is demonstrable without a backend. It never talks to the network, never touches
 * Dexie live caches (demo uses its own namespace) and every screen shows an unmistakable DEMO banner.
 */
import {
  allocateCogsOutflow, allocateLandedCost, allocateReturnCogs, calculateCart, calculateMarginBps, can, encodeBarcode, scanCodeKey,
  fiscalYearCode, formatOrderNumber, prorateLineLandedCost, quoteSale, type SaleVariant, type StorefrontRole,
} from '@storefront/domain';
import { generateStoreCode } from '../../lib/scan/store-code';
import { StorefrontApiError } from '../../lib/api';
import type { CatalogImportProductInput } from '@storefront/contracts';
import type {
  Api, AuditLogEntry, BulkBarcodeResult, BundleDefinition, CashierReportRow, CatalogBulkPreviewRow, CheckoutBody, Customer, ExistingSkuMode, ImportCommitResult, ImportPreview, ImportRequest, InventoryCount, InventoryItem, InventoryMovement, Me, Order, Organization, Product, Receipt, Register,
  RegisterSession, ReorderSuggestion, ReportSummary, ReturnBody, SerialItem, InventoryBatch, Store, TeamMember, TeamOperator, TenderMethod, Transfer, ValuationSummary, Variant, WooEvent, WooStatus, CashMovement, Supplier, PurchaseOrderDetail, PurchaseOrderSummary,
} from '../types';
import { mergeImportPreview, parseImportRequest } from '../catalog-import';
import * as R from './reports';
import { DEMO_IDS, demoCategories, demoReceiptExtras } from './seed';
import { classicProfile } from './profiles/classic';
import { loadDemoProfile } from './profiles';
import type { DemoSeed, DemoSlug } from './profiles/types';
import { createDemoShopAdmin, type DemoShopAdminHost, type ReservationRecord } from './shop-admin';

type DB = {
  org: Organization; stores: Store[]; registers: Register[]; team: TeamMember[]; categories: typeof demoCategories; products: Product[];
  inventory: InventoryItem[]; movements: InventoryMovement[]; sessions: RegisterSession[]; orders: Order[]; customers: Customer[];
  idem: Record<string, { hash: string; orderId: string }>; seq: number; role: StorefrontRole; woo: { connected: boolean; siteUrl?: string; lastSyncAt?: string | null };
  imports: Record<string, { products: CatalogImportProductInput[]; storeId?: string; existingSkuMode: ExistingSkuMode }>; transfers?: Transfer[]; transferCosts?: Record<string, Record<string, { unitCostMinor: number; totalCostMinor: number }>>;
  orderCogs?: Record<string, { total: number; items: Record<string, number> }>;
  returnCogs?: Record<string, { amountReversed: number; storeId: string; createdAt: string; byVariant: Record<string, number> }[]>;
  cashMovements?: Record<string, number>; cashMovementEntries?: Record<string, CashMovement[]>; suppliers?: Supplier[]; purchaseOrders?: PurchaseOrderDetail[]; receipts?: Record<string, string>;
  pins?: Record<string, string>; auditLog?: AuditLogEntry[]; activeUserId?: string;
  inventoryCounts?: InventoryCount[];
  reorderPolicies?: Record<string,{reorderPoint:number;targetStock:number;leadTimeDays:number;safetyStock:number;preferredSupplierId?:string|null;enabled:boolean;snoozedUntil?:string|null}>;
  catalogVersions?:Record<string,number>;
  serialItems?:SerialItem[];
  inventoryBatches?:InventoryBatch[];
  bundles?:BundleDefinition[];
  extras?: R.DemoExtras;
  profileSlug?: DemoSlug;
  /** Demo shop orders: what each reservation took from stock (so it is taken once and given back exactly) and confirmed-payment keys. */
  shopReserved?: Record<string, ReservationRecord>;
  shopIdem?: Record<string, { hash: string; orderId: string }>;
};
const KEY = 'storefront-demo-db-v1';
export { DEMO_FLAG_KEY } from './flag';

const uid = () => crypto.randomUUID();
const fail = (status: number, code: string, message: string, details: unknown = []): never => { throw new StorefrontApiError(code, message, status, details); };

function fromSeed(seed: DemoSeed, slug: DemoSlug): DB {
  const s = structuredClone(seed);
  return {
    org: s.org, stores: s.stores, registers: s.registers, team: s.team, categories: s.categories, products: s.products, inventory: s.inventory,
    movements: [], sessions: [], orders: s.orders, customers: s.customers, idem: {},
    // New sales continue the numbering after the seeded history, so numbers never collide.
    seq: 1000 + s.orders.length, role: 'owner', woo: { connected: false }, imports: {},
    serialItems: s.serialItems, inventoryBatches: s.inventoryBatches, bundles: s.bundles, profileSlug: slug,
  };
}
const fresh = (): DB => fromSeed(classicProfile.build(new Date()), 'classic');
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
    const row = db.inventory.find((i) => i.variantId === variantId && i.storeId === db.stores[0]?.id);
    if (row) { row.onHand = Math.max(0, row.onHand - quantity); save(); }
  },
  firstSingleUnitVariant: () => db.inventory.find((i) => i.storeId === db.stores[0]?.id && i.onHand === 1)?.variantId ?? null,
  profileSlug: (): DemoSlug => db.profileSlug ?? 'classic',
  /** Starts a fresh sandbox for one demo shop. Nothing of the previous shop survives. */
  async loadProfile(slug: DemoSlug) {
    const profile = slug === 'classic' ? classicProfile : await loadDemoProfile(slug);
    db = fromSeed(profile.build(new Date()), slug);
    fault = null;
    save();
  },
  /** Restores the active shop to its seeded state. Synchronous for the classic shop. */
  async reset() {
    const slug = db.profileSlug ?? 'classic';
    const profile = slug === 'classic' ? classicProfile : await loadDemoProfile(slug);
    db = fromSeed(profile.build(new Date()), slug);
    fault = null;
    save();
  },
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
  // Orders placed in the demo shop hold stock like live ones; bring the shelf up to date before any register call reads it.
  demoShopAdmin.syncReservations();
  const result = fn();
  save();
  if (fault === 'lose-response' && perm === 'sales:create') { fault = null; throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Response lost (demo simulation)', 0); }
  return structuredClone(result);
}

const allVariants = () => db.products.flatMap((p) => p.variants.map((v) => ({ p, v })));
const findVariant = (idv: string) => allVariants().find((x) => x.v.id === idv);
/** Cost (or retail) of `quantity` stock units; weighted items price per `priceBasisQuantity` (e.g. per 1000 g). */
const basisOf = (v?: { priceBasisQuantity?: number }) => v?.priceBasisQuantity ?? 1;
const costOf = (variantId: string, quantity: number): number => { const v = findVariant(variantId)?.v; return Math.round((v?.costMinor ?? 0) * quantity / basisOf(v)); };
const dayStart = (d: string) => new Date(`${d}T00:00:00.000Z`).getTime();

function stock(storeId: string, variantId: string): InventoryItem {
  let row = db.inventory.find((i) => i.storeId === storeId && i.variantId === variantId);
  const v = findVariant(variantId)?.v;
  if (!row) {
    const cost = v?.costMinor ?? 0;
    row = { storeId, variantId, onHand: 0, lowStockThreshold: 5, avgCostMinor: cost, totalCostMinor: 0 };
    db.inventory.push(row);
  } else if (row.avgCostMinor === undefined || row.totalCostMinor === undefined) {
    const cost = v?.costMinor ?? 0;
    row.avgCostMinor = cost;
    row.totalCostMinor = row.onHand > 0 ? costOf(variantId, row.onHand) : 0;
  }
  return row;
}
function move(
  storeId: string, variantId: string, delta: number, reason: string, reference?: string, note?: string,
  explicitUnitCostMinor?: number, explicitCostDeltaMinor?: number,
): { unitCostMinor: number; costDeltaMinor: number } {
  const s = stock(storeId, variantId);
  const vCost = findVariant(variantId)?.v.costMinor ?? 0;
  const fallback = s.avgCostMinor && s.avgCostMinor > 0 ? s.avgCostMinor : vCost;
  let unitCostMinor = 0;
  let costDeltaMinor = 0;
  if (explicitCostDeltaMinor !== undefined) {
    unitCostMinor = explicitUnitCostMinor ?? fallback;
    costDeltaMinor = explicitCostDeltaMinor;
  } else if (delta > 0) {
    unitCostMinor = explicitUnitCostMinor ?? fallback;
    costDeltaMinor = delta * unitCostMinor;
  } else if (delta < 0) {
    const out = allocateCogsOutflow(s.onHand, s.totalCostMinor ?? 0, -delta, fallback);
    unitCostMinor = out.unitCostMinor;
    costDeltaMinor = -out.totalCostMinor;
  }
  s.onHand += delta;
  if (s.onHand <= 0) {
    s.totalCostMinor = 0;
    if (reason === 'revaluation' && explicitUnitCostMinor !== undefined) s.avgCostMinor = explicitUnitCostMinor;
    else if (unitCostMinor > 0) s.avgCostMinor = unitCostMinor;
  } else {
    s.totalCostMinor = Math.max(0, (s.totalCostMinor ?? 0) + costDeltaMinor);
    s.avgCostMinor = Number((BigInt(s.totalCostMinor) + BigInt(s.onHand) / 2n) / BigInt(s.onHand));
  }
  db.movements.unshift({
    id: uid(), variantId, storeId, delta, reason, note: note ?? null, reference: reference ?? null,
    unitCostMinor, costDeltaMinor, actor: 'Demo user', createdAt: new Date().toISOString(),
  });
  return { unitCostMinor, costDeltaMinor };
}

function toReceipt(order: Order): Receipt {
  const store = db.stores.find((s) => s.id === order.storeId);
  const lines = order.lines.map((l) => {
    const productId = allVariants().find(({ v }) => v.id === l.variantId)?.p.id;
    const extra = productId ? demoReceiptExtras[productId] : undefined;
    return extra ? { ...l, imageUrl: extra.imageUrl, shortDescription: extra.shortDescription } : l;
  });
  return {
    order: { ...order, lines },
    store: { name: store?.name ?? 'Store', address: store?.address, phone: store?.phone, email: store?.email, website: store?.website },
    organization: { name: db.org.name, receiptHeader: db.org.receiptHeader, receiptFooter: db.org.receiptFooter, taxId: db.org.taxId, receiptTemplate: db.org.receiptTemplate, logoUrl: db.org.logoUrl },
    printedAt: new Date().toISOString(),
  };
}
const addAudit = (action: string, targetId: string | null = null, detail?: unknown) => {
  db.auditLog ??= [];
  db.auditLog.unshift({
    id: uid(), actorId: db.activeUserId ?? DEMO_IDS.user, actorEmail: 'demo@demo.invalid',
    action, targetId, detailJson: detail ? JSON.stringify(detail) : null, createdAt: new Date().toISOString(),
  });
};
const meOf = (): Me => ({
  user: { id: DEMO_IDS.user, email: 'demo@demo.invalid', name: db.role === 'owner' ? 'Demo Owner' : db.role === 'manager' ? 'Demo Manager' : db.role === 'cashier' ? 'Demo Cashier' : 'Demo Inventory clerk', emailVerified: true },
  organization: db.org, role: db.role, stores: db.stores, csrfToken: 'demo-csrf',
});

const filterOrders = (p: import('../types').OrderQuery) => db.orders.filter((o) =>
  o.storeId === p.storeId &&
  (!p.from || new Date(o.createdAt).getTime() >= dayStart(p.from)) &&
  (!p.to || new Date(o.createdAt).getTime() < dayStart(p.to) + 86_400_000) &&
  (!p.status || p.status === 'all' || o.status === p.status) &&
  (!p.method || p.method === 'all' || o.payments.some((x) => x.method === p.method && x.amountMinor > 0)) &&
  (!p.cashierId || p.cashierId === DEMO_IDS.user) &&
  (p.minMinor === undefined || o.totalMinor >= p.minMinor) &&
  (p.maxMinor === undefined || o.totalMinor <= p.maxMinor) &&
  (!p.search || `${o.number} ${o.customerName ?? ''}`.toLowerCase().includes(p.search.toLowerCase()))
).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
const extras = (): R.DemoExtras => (db.extras ??= { views: [], schedules: [] });
const reportCtx = (): R.DemoReportCtx => ({
  orders: db.orders, customers: db.customers, categories: db.categories, stores: db.stores, sessions: db.sessions, inventory: db.inventory,
  findVariant, dayStart,
  costOf: (o, lineId, variantId, quantity) => db.orderCogs?.[o.id]?.items[lineId] ?? costOf(variantId, quantity),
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
  updateRegister: (idv, body) => run(() => { const r = db.registers.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Register not found'); Object.assign(r, body); return r; }, 'members:manage'),
  listTeam: () => run(() => db.team.map((m) => ({ ...m, hasPin: !!(db.pins?.[m.id] ?? (m.role !== 'inventory' ? '1234' : undefined)) })), 'members:manage'),
  listOperators: () => run((): TeamOperator[] => db.team.filter((m) => m.status === 'active').map((m) => ({ id: m.id, email: m.email, name: m.name, role: m.role, hasPin: !!(db.pins?.[m.id] ?? true) }))),
  setMyPin: (pin) => run(() => { db.pins ??= {}; const idv = db.activeUserId ?? DEMO_IDS.user; if (pin) db.pins[idv] = pin; else delete db.pins[idv]; addAudit(pin ? 'team.pin_set' : 'team.pin_cleared', idv); return { hasPin: !!pin }; }),
  pinSwitch: (body) => run(() => {
    const member = db.team.find((m) => m.id === body.userId && m.status === 'active') ?? fail(401, 'INVALID_PIN', 'Incorrect staff PIN.');
    const expected = db.pins?.[member.id] ?? '1234';
    if (body.pin !== expected) fail(401, 'INVALID_PIN', 'Incorrect staff PIN.');
    db.role = member.role; db.activeUserId = member.id;
    addAudit('auth.pin_switched', member.id);
    return meOf();
  }),
  requestManagerOverride: (body) => run(() => {
    const mgr = db.team.find((m) => (body.managerUserId ? m.id === body.managerUserId : m.email === body.email) && ['owner', 'manager'].includes(m.role) && m.status === 'active') ?? fail(401, 'INVALID_CREDENTIALS', 'Invalid manager credentials.');
    if (body.pin !== undefined && body.pin !== (db.pins?.[mgr.id] ?? '1234')) fail(401, 'INVALID_CREDENTIALS', 'Invalid manager PIN.');
    const token = uid();
    demoOverrides.add(token);
    addAudit('auth.manager_override_issued', mgr.id, { action: body.action });
    return { overrideToken: token, managerId: mgr.id, expiresAt: Math.floor(Date.now() / 1000) + 180 };
  }),
  inviteMember: (body) => run(() => { const m: TeamMember = { id: uid(), name: body.email.split('@')[0] ?? body.email, email: body.email, role: body.role, status: 'invited', storeIds: body.storeIds }; db.team.push(m); return m; }, 'members:manage'),
  updateMember: (idv, body) => run(() => { const m = db.team.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Member not found'); const { pin, ...rest } = body; Object.assign(m, rest); if (pin !== undefined) { db.pins ??= {}; if (pin) db.pins[idv] = pin; else delete db.pins[idv]; } return { ...m, hasPin: !!(db.pins?.[idv]) }; }, 'members:manage'),
  listAuditLog: () => run(() => ({ data: db.auditLog ?? [], page: { cursor: null } }), 'members:manage'),
  listCategories: () => run(() => db.categories),
  createCategory: (name) => run(() => { const c = { id: uid(), name }; db.categories.push(c); return c; }, 'catalog:write'),
  posBootstrap: (storeId,page) => run(() => {
    if(!page)return {categories:db.categories,products:db.products,stock:storeId?db.inventory.filter(i=>i.storeId===storeId):[]};
    const q=page.search?.trim().toLowerCase()??'',limit=Math.max(1,Math.min(100,page.limit??100));
    const rows=db.products.filter(p=>p.active&&(!page.categoryId||p.categoryId===page.categoryId)).flatMap(p=>p.variants.filter(v=>v.id>(page.cursor??'')&&(!q||[p.name,v.name,v.sku,v.barcode,...(v.barcodeAliases??[])].some(x=>x?.toLowerCase().includes(q)))).map(v=>({p,v}))).sort((a,b)=>a.v.id.localeCompare(b.v.id));
    const products=new Map<string,Product>();for(const {p,v} of rows.slice(0,limit)){const prior=products.get(p.id);if(prior)prior.variants.push(v);else products.set(p.id,{...p,variants:[v]});}
    return {categories:[],products:[...products.values()],stock:[],nextCursor:rows.length>limit?rows[limit-1]!.v.id:null};
  },'catalog:read'),
  listAllProducts: (params) => run(() => db.products.filter((p) => (!params?.categoryId || p.categoryId === params.categoryId) && (!params?.search || p.name.toLowerCase().includes(params.search.toLowerCase()))), 'catalog:read'),
  getProduct: (idv) => run(() => db.products.find((p) => p.id === idv) ?? fail(404, 'NOT_FOUND', 'Product not found'), 'catalog:read'),
  createProduct: (body) => run(() => {
    if (!body.name.trim()) fail(422, 'VALIDATION_ERROR', 'Name is required', [{ path: ['name'], message: 'Name is required' }]);
    const pid = uid();
    const product: Product = {
      id: pid,
      name: body.name.trim(),
      categoryId: body.categoryId ?? null,
      brand: body.brand ?? null,
      description: body.description ?? null,
      imageUrl: null,
      active: true,
      variants: body.variants.map((x) => ({
        ...x,
        unit: x.unit ?? 'pcs',
        taxCode: x.taxCode ?? null,
        id: uid(),
        productId: pid,
      })),
    };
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
    const v: Variant = { ...rest, unit: rest.unit ?? 'pcs', taxCode: rest.taxCode ?? null, id: uid(), productId: p.id }; p.variants.push(v); return v;
  }, 'catalog:write'),
  addVariantBarcodeAlias: (idv,barcode,format) => run(()=>{
    const hit=findVariant(idv)??fail(404,'NOT_FOUND','Variant not found');
    try{encodeBarcode(barcode,format);}catch{return fail(422,'INVALID_BARCODE','Invalid barcode or check digit.');}
    const aliases=hit.v.barcodeAliases??=[];
    if(aliases.includes(barcode))return {barcode};
    if(aliases.length>=20)return fail(409,'SCAN_ALIAS_LIMIT','Too many alternate barcodes.');
    if(allVariants().some(({v})=>v.id!==idv&&[v.sku,v.barcode,...(v.barcodeAliases??[])].some(code=>code&&scanCodeKey(code)===scanCodeKey(barcode))))return fail(409,'SCAN_CODE_CONFLICT','Code belongs to another variant.');
    aliases.push(barcode);return {barcode};
  },'catalog:write'),
  removeVariantBarcodeAlias: (idv,barcode) => run(()=>{const hit=findVariant(idv)??fail(404,'NOT_FOUND','Variant not found');hit.v.barcodeAliases=(hit.v.barcodeAliases??[]).filter(code=>code!==barcode);return {barcode};},'catalog:write'),
  generateVariantBarcode: (idv) => run(() => {
    const hit = findVariant(idv) ?? fail(404, 'NOT_FOUND', 'Variant not found');
    if (hit.v.barcode) return { barcode: hit.v.barcode };
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateStoreCode();
      if (!allVariants().some(({ v }) => [v.barcode,v.sku,...(v.barcodeAliases??[])].some(c=>c&&scanCodeKey(c)===scanCodeKey(code)))) { hit.v.barcode = code; return { barcode: code }; }
    }
    return fail(409, 'CONFLICT', 'Unable to allocate a barcode. Retry.');
  }, 'catalog:write'),
  generateVariantBarcodes: (ids) => run((): BulkBarcodeResult[] => {
    if (ids.length < 1 || ids.length > 100) fail(400, 'VALIDATION_ERROR', 'Send between 1 and 100 variants at a time.');
    return [...new Set(ids)].map((variantId): BulkBarcodeResult => {
      const hit = findVariant(variantId);
      if (!hit) return { variantId, status: 'not_found' };
      if (!hit.p.active) return { variantId, status: 'inactive' };
      if (hit.v.barcode) return { variantId, status: 'already_has_code', barcode: hit.v.barcode };
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = generateStoreCode();
        if (!allVariants().some(({ v }) => [v.barcode, v.sku, ...(v.barcodeAliases ?? [])].some((c) => c && scanCodeKey(c) === scanCodeKey(code)))) { hit.v.barcode = code; return { variantId, status: 'generated', barcode: code }; }
      }
      return { variantId, status: 'failed' };
    });
  }, 'catalog:write'),
  updateVariant: (idv, body) => run(() => { const hit = findVariant(idv) ?? fail(404, 'NOT_FOUND', 'Variant not found'); Object.assign(hit.v, body); return hit.v as Variant; }, 'catalog:write'),
  findVariantByCode: (code,storeId) => run(() => {const serial=db.serialItems?.find(s=>s.identifier.toUpperCase()===code.trim().toUpperCase()&&s.status==='in_stock'&&(!storeId||s.storeId===storeId));if(serial){const found=findVariant(serial.variantId);return found?{...found.v,trackingMode:'serial' as const,selectedSerialItem:{id:serial.id,identifier:serial.identifier,kind:serial.kind,warrantyMonths:serial.warrantyMonths}}:null;}const matches=allVariants().filter(({v})=>[v.barcode,v.sku,...(v.barcodeAliases??[])].some(c=>c&&scanCodeKey(c)===scanCodeKey(code)));if(matches.length>1)return null;if(matches.length===1)return matches[0]!.v;if(/^2\d{12}$/.test(code)){const sum=[...code.slice(0,12)].reduce((n,ch,i)=>n+Number(ch)*(i%2===0?1:3),0);if((10-sum%10)%10===Number(code[12])){const plu=code.slice(2,7),quantity=Number(code.slice(7,12)),found=allVariants().find(({v})=>v.scalePlu===plu&&v.measurementMode==='weighted');if(found&&quantity>0&&quantity%(found.v.quantityStep??1)===0)return {...found.v,selectedQuantity:quantity};}}return null;}, 'catalog:read'),
  listImportJobs:()=>run(()=>[], 'catalog:write'),
  previewImport: (input: string | ImportRequest): Promise<ImportPreview> => run(() => {
    const parsed = parseImportRequest(input, {
      currency: db.org.currency,
      defaultTaxRateBps: db.org.defaultTaxRateBps ?? 0,
      taxInclusive: !!db.org.taxInclusive,
    });
    const existingSkuMode: ExistingSkuMode = typeof input === 'string' ? 'ignore' : (input.existingSkuMode ?? 'ignore');
    const explicitStoreId = typeof input === 'object' ? input.storeId : undefined;
    const hasStock = parsed.products.some((p) => p.variants.some((v) => (v.initialStock ?? 0) > 0));
    const storeId = explicitStoreId ?? (db.stores.length === 1 ? db.stores[0]!.id : undefined);
    const needsStore = hasStock && !storeId;

    const existingSkus = new Set(allVariants().map(({ v }) => v.sku.toLowerCase()));
    const skippedBySku = new Map<string, string>();
    const errorsBySku = new Map<string, string>();

    for (const p of parsed.products) {
      for (const v of p.variants) {
        const skuKey = v.sku.toLowerCase();
        if (existingSkus.has(skuKey) && existingSkuMode === 'ignore') {
          skippedBySku.set(skuKey, 'Existing SKU will be ignored.');
          continue;
        }
        if (needsStore && (v.initialStock ?? 0) > 0) {
          errorsBySku.set(skuKey, 'Select a target store for opening stock.');
        }
      }
    }

    const importId = uid();
    const preview = mergeImportPreview(importId, parsed, { skippedBySku, errorsBySku, needsStore, existingSkuMode });
    if (preview.errorCount === 0 && !needsStore && parsed.products.length > 0 && preview.validCount > 0) {
      db.imports[importId] = { products: parsed.products, storeId, existingSkuMode };
    }
    return preview;
  }, 'catalog:write'),
  commitImport: (importId, opts): Promise<ImportCommitResult> => run(() => {
    const entry = db.imports[importId] ?? fail(404, 'NOT_FOUND', 'Import not found');
    const skuMap = new Map<string, { p: Product; v: Variant }>();
    for (const item of allVariants()) skuMap.set(item.v.sku.toLowerCase(), item);

    const resolveCategoryId = (name?: string): { id: string | null; createdName?: string } => {
      const clean = (name ?? '').trim();
      if (!clean) return { id: null };
      const existing = db.categories.find((c) => c.name.toLowerCase() === clean.toLowerCase());
      if (existing) return { id: existing.id };
      const createdCat = { id: uid(), name: clean };
      db.categories.push(createdCat);
      return { id: createdCat.id, createdName: clean };
    };

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const categoriesCreated: string[] = [];

    for (const prod of entry.products) {
      const catRes = resolveCategoryId(prod.category);
      if (catRes.createdName) categoriesCreated.push(catRes.createdName);
      const matchedParents = new Set<Product>();
      for (const v of prod.variants) {
        const match = skuMap.get(v.sku.toLowerCase());
        if (match) matchedParents.add(match.p);
      }

      if (matchedParents.size > 0) {
        const parent = [...matchedParents][0]!;
        if (entry.existingSkuMode === 'update') {
          parent.name = prod.name;
          if (catRes.id) parent.categoryId = catRes.id;
          if (prod.brand !== undefined) parent.brand = prod.brand;
          if (prod.description !== undefined) parent.description = prod.description;
          if (prod.status !== undefined) parent.active = prod.status === 'active';
        }
        for (const v of prod.variants) {
          const hit = skuMap.get(v.sku.toLowerCase());
          if (hit) {
            if (entry.existingSkuMode === 'ignore') {
              skipped += 1;
              continue;
            }
            Object.assign(hit.v, {
              name: v.variantName ?? prod.name,
              barcode: v.barcode ?? hit.v.barcode ?? null,
              unit: v.unit ?? hit.v.unit ?? 'pcs',
              taxCode: v.taxCode ?? hit.v.taxCode ?? null,
              priceMinor: v.priceMinor,
              costMinor: v.costMinor ?? 0,
              taxRateBps: v.taxRateBps ?? db.org.defaultTaxRateBps ?? 0,
              taxMode: v.taxMode ?? (db.org.taxInclusive ? 'inclusive' : 'exclusive'),
              trackStock: v.trackStock ?? true,
            });
            if (entry.storeId) {
              const bal = stock(entry.storeId, hit.v.id);
              if (v.lowStockThreshold !== undefined) bal.lowStockThreshold = v.lowStockThreshold;
              if ((v.initialStock ?? 0) > 0) {
                move(entry.storeId, hit.v.id, v.initialStock!, 'import_restock', importId, 'Imported stock increment', v.costMinor ?? 0);
              }
            }
            updated += 1;
          } else {
            const nv: Variant = {
              id: uid(),
              productId: parent.id,
              name: v.variantName ?? prod.name,
              sku: v.sku,
              barcode: v.barcode ?? null,
              unit: v.unit ?? 'pcs',
              taxCode: v.taxCode ?? null,
              priceMinor: v.priceMinor,
              costMinor: v.costMinor ?? 0,
              currency: db.org.currency,
              taxRateBps: v.taxRateBps ?? db.org.defaultTaxRateBps ?? 0,
              taxMode: v.taxMode ?? (db.org.taxInclusive ? 'inclusive' : 'exclusive'),
              trackStock: v.trackStock ?? true,
            };
            parent.variants.push(nv);
            skuMap.set(nv.sku.toLowerCase(), { p: parent, v: nv });
            if (entry.storeId) {
              const bal = stock(entry.storeId, nv.id);
              if (v.lowStockThreshold !== undefined) bal.lowStockThreshold = v.lowStockThreshold;
              if ((v.initialStock ?? 0) > 0) {
                move(entry.storeId, nv.id, v.initialStock!, 'import_opening', importId, 'Imported opening stock', v.costMinor ?? 0);
              }
            }
          }
        }
      } else {
        const pid = uid();
        const variants: Variant[] = prod.variants.map((v) => ({
          id: uid(),
          productId: pid,
          name: v.variantName ?? prod.name,
          sku: v.sku,
          barcode: v.barcode ?? null,
          unit: v.unit ?? 'pcs',
          taxCode: v.taxCode ?? null,
          priceMinor: v.priceMinor,
          costMinor: v.costMinor ?? 0,
          currency: db.org.currency,
          taxRateBps: v.taxRateBps ?? db.org.defaultTaxRateBps ?? 0,
          taxMode: v.taxMode ?? (db.org.taxInclusive ? 'inclusive' : 'exclusive'),
          trackStock: v.trackStock ?? true,
        }));
        const newProd: Product = {
          id: pid,
          name: prod.name,
          categoryId: catRes.id,
          brand: prod.brand ?? null,
          description: prod.description ?? null,
          imageUrl: null,
          active: prod.status !== 'archived',
          variants,
        };
        db.products.unshift(newProd);
        for (let idx = 0; idx < variants.length; idx += 1) {
          const nv = variants[idx]!;
          const rawV = prod.variants[idx]!;
          skuMap.set(nv.sku.toLowerCase(), { p: newProd, v: nv });
          if (entry.storeId) {
            const bal = stock(entry.storeId, nv.id);
            if (rawV.lowStockThreshold !== undefined) bal.lowStockThreshold = rawV.lowStockThreshold;
            if ((rawV.initialStock ?? 0) > 0) {
              move(entry.storeId, nv.id, rawV.initialStock!, 'import_opening', importId, 'Imported opening stock', rawV.costMinor ?? 0);
            }
          }
        }
        created += 1;
      }
    }

    delete db.imports[importId];
    opts?.onProgress?.(1, 1);
    return { created, updated, skipped, categoriesCreated };
  }, 'catalog:write'),
  listInventory: (storeId) => run(() => db.inventory.filter((i) => i.storeId === storeId).map((i) => {
    const s = stock(i.storeId, i.variantId);
    if (db.role === 'cashier') {
      const { avgCostMinor: _a, totalCostMinor: _t, retailValueMinor: _r, ...rest } = s;
      return rest;
    }
    const price = findVariant(i.variantId)?.v.priceMinor ?? 0;
    return { ...s, retailValueMinor: Math.max(0, s.onHand) * price };
  }), 'inventory:read'),
  updateStockThreshold: (body) => run(() => { stock(body.storeId, body.variantId).lowStockThreshold = body.lowStockThreshold; }, 'inventory:write'),
  listMovements: (storeId, variantId) => run(() => db.movements
    .filter((m) => m.storeId === storeId && (!variantId || m.variantId === variantId))
    .map((m) => db.role === 'cashier' ? (({ unitCostMinor: _u, costDeltaMinor: _d, ...rest }) => rest)(m) : m), 'inventory:read'),
  listInventoryCounts: (storeId) => run(() => (db.inventoryCounts ?? []).filter((c) => c.storeId === storeId).map(c=>c.status==='draft'?{...c,absoluteDiscrepancy:null,lines:undefined}:c), 'inventory:read'),
  getInventoryCount: (idv) => run(() => {const c=(db.inventoryCounts ?? []).find((c) => c.id === idv) ?? fail(404,'NOT_FOUND','Inventory count not found.');return c.status==='draft'?{...c,lines:c.lines?.map(l=>({...l,expectedQuantity:null,expectedVersion:null,discrepancyQuantity:null}))}:c;}, 'inventory:read'),
  createInventoryCount: (body) => run(() => {
    db.inventoryCounts ??= [];
    const chosen = body.kind === 'full'
      ? db.inventory.filter((i) => i.storeId === body.storeId).map((i) => i.variantId)
      : (body.variantIds ?? []);
    if (!chosen.length) fail(422,'VALIDATION_ERROR','Choose at least one item.');
    const createdAt=new Date().toISOString();
    const count:InventoryCount={id:uid(),storeId:body.storeId,kind:body.kind,name:body.name,status:'draft',note:body.note??null,createdAt,updatedAt:createdAt,
      lineCount:chosen.length,countedCount:0,absoluteDiscrepancy:0,lines:chosen.map((variantId)=>{
        const found=findVariant(variantId),expected=stock(body.storeId,variantId).onHand;
        return {variantId,productName:found?.p.name??'Item',variantName:found?.v.name??'Default',sku:found?.v.sku??null,expectedQuantity:expected,expectedVersion:0,countedQuantity:null,discrepancyQuantity:null,updatedAt:createdAt};
      })};
    db.inventoryCounts.unshift(count);return {...count,absoluteDiscrepancy:null,lines:count.lines?.map(l=>({...l,expectedQuantity:null,expectedVersion:null,discrepancyQuantity:null}))};
  },'inventory:write'),
  setInventoryCountLine: (countId,variantId,countedQuantity) => run(() => {
    const count=(db.inventoryCounts??[]).find((c)=>c.id===countId)??fail(404,'NOT_FOUND','Inventory count not found.');
    if(count.status!=='draft')fail(409,'COUNT_LOCKED','Count is no longer editable.');
    const line=count.lines?.find((l)=>l.variantId===variantId)??fail(404,'NOT_FOUND','Count line not found.');
    line.countedQuantity=countedQuantity;line.discrepancyQuantity=countedQuantity-(line.expectedQuantity??0);line.updatedAt=new Date().toISOString();
    count.countedCount=count.lines?.filter((l)=>l.countedQuantity!==null).length??0;
  },'inventory:write'),
  submitInventoryCount: (idv) => run(() => {
    const count=(db.inventoryCounts??[]).find((c)=>c.id===idv)??fail(404,'NOT_FOUND','Inventory count not found.');
    if(count.status!=='draft'||count.lines?.some((l)=>l.countedQuantity===null))fail(409,'COUNT_INCOMPLETE','Every item needs a count.');
    count.status='submitted';count.submittedAt=new Date().toISOString();return count;
  },'inventory:write'),
  approveInventoryCount: (idv) => run(() => {
    if(db.role!=='owner'&&db.role!=='manager')fail(403,'FORBIDDEN','A manager or owner must approve discrepancies.');
    const count=(db.inventoryCounts??[]).find((c)=>c.id===idv)??fail(404,'NOT_FOUND','Inventory count not found.');
    if(count.status==='approved')return count;
    if(count.status!=='submitted')fail(409,'COUNT_LOCKED','Only a submitted count can be approved.');
    if(count.lines?.some(l=>stock(count.storeId,l.variantId).onHand!==l.expectedQuantity))fail(409,'COUNT_APPROVAL_STALE','Stock changed after opening. Start a new count.');
    for(const line of count.lines??[]){const live=stock(count.storeId,line.variantId);const delta=(line.countedQuantity??live.onHand)-live.onHand;if(delta)move(count.storeId,line.variantId,delta,'inventory_count',count.id.slice(0,8));}
    count.status='approved';count.approvedAt=new Date().toISOString();return count;
  },'inventory:write'),
  rejectInventoryCount: (idv,note) => run(() => {
    if(db.role!=='owner'&&db.role!=='manager')fail(403,'FORBIDDEN','A manager or owner must reject counts.');
    const count=(db.inventoryCounts??[]).find((c)=>c.id===idv)??fail(404,'NOT_FOUND','Inventory count not found.');
    if(count.status!=='submitted')fail(409,'COUNT_LOCKED','Only a submitted count can be rejected.');
    count.status='rejected';count.note=note;return count;
  },'inventory:write'),
  listReorderSuggestions: (storeId) => run(() => db.inventory.filter(i=>i.storeId===storeId).map((i):ReorderSuggestion=>{
    const found=findVariant(i.variantId),policy=db.reorderPolicies?.[`${storeId}:${i.variantId}`];
    const reorderPoint=policy?.reorderPoint??i.lowStockThreshold??5,targetStock=policy?.targetStock??Math.max(reorderPoint*2,10),sold30=Math.max(0,24-i.onHand),dailyVelocity=sold30/30;
    const effectiveTarget=Math.max(targetStock,reorderPoint+Math.ceil(dailyVelocity*(policy?.leadTimeDays??7)+(policy?.safetyStock??0)));
    const snoozed=policy?.snoozedUntil&&Date.parse(policy.snoozedUntil)>Date.now();
    return {variantId:i.variantId,productName:found?.p.name??'Item',variantName:found?.v.name??'Default',sku:found?.v.sku??null,onHand:i.onHand,onOrder:0,reorderPoint,targetStock,effectiveTarget,
      leadTimeDays:policy?.leadTimeDays??7,safetyStock:policy?.safetyStock??0,sold30,dailyVelocity,daysCover:dailyVelocity?i.onHand/dailyVelocity:null,suggestedQuantity:Math.max(0,effectiveTarget-i.onHand),preferredSupplierId:policy?.preferredSupplierId??null,enabled:policy?.enabled??true,alert:!snoozed&&(policy?.enabled??true)&&i.onHand<=reorderPoint,snoozedUntil:policy?.snoozedUntil??null};
  }),'inventory:read'),
  updateReorderPolicy: (variantId,body) => run(() => {db.reorderPolicies??={};db.reorderPolicies[`${body.storeId}:${variantId}`]={...body};stock(body.storeId,variantId).lowStockThreshold=body.reorderPoint;},'inventory:write'),
  snoozeLowStockAlert: (variantId,storeId,hours) => run(() => {db.reorderPolicies??={};const key=`${storeId}:${variantId}`;const current=db.reorderPolicies[key]??{reorderPoint:5,targetStock:10,leadTimeDays:7,safetyStock:0,enabled:true};db.reorderPolicies[key]={...current,snoozedUntil:new Date(Date.now()+hours*3600000).toISOString()};},'inventory:write'),
  previewCatalogBulkUpdate: (body) => run(() => {
    const adjust=(n:number,e:typeof body.price)=>e.mode==='keep'?n:e.mode==='set'?e.valueMinor:Math.round(n*(10000+e.basisPoints)/10000);
    const rows:CatalogBulkPreviewRow[]=body.variantIds.map(variantId=>{const found=findVariant(variantId)??fail(404,'NOT_FOUND','Variant not found.');return {variantId,catalogVersion:db.catalogVersions?.[variantId]??0,productId:found.p.id,productName:found.p.name,variantName:found.v.name,sku:found.v.sku??null,priceMinor:found.v.priceMinor,newPriceMinor:adjust(found.v.priceMinor,body.price),costMinor:found.v.costMinor??0,newCostMinor:adjust(found.v.costMinor??0,body.cost),categoryId:found.p.categoryId??null,newCategoryId:body.categoryId===undefined?found.p.categoryId??null:body.categoryId,status:found.p.active?'active':'archived',newStatus:body.status??(found.p.active?'active':'archived')};});
    return {rows,changedCount:rows.filter(r=>r.priceMinor!==r.newPriceMinor||r.costMinor!==r.newCostMinor||r.categoryId!==r.newCategoryId||r.status!==r.newStatus).length};
  },'catalog:price'),
  commitCatalogBulkUpdate: (body,expectedVersions,idempotencyKey) => run(() => {
    const prior=db.idem[`bulk:${idempotencyKey}`];if(prior)return {operationId:prior.orderId,updatedCount:body.variantIds.length};
    db.catalogVersions??={};const adjust=(n:number,e:typeof body.price)=>e.mode==='keep'?n:e.mode==='set'?e.valueMinor:Math.round(n*(10000+e.basisPoints)/10000);
    for(const variantId of body.variantIds)if((db.catalogVersions[variantId]??0)!==expectedVersions[variantId])fail(409,'CATALOG_BULK_STALE','Catalog changed after preview.');
    for(const variantId of body.variantIds){const found=findVariant(variantId)!;found.v.priceMinor=adjust(found.v.priceMinor,body.price);found.v.costMinor=adjust(found.v.costMinor??0,body.cost);if(body.categoryId!==undefined)found.p.categoryId=body.categoryId;if(body.status)found.p.active=body.status==='active';db.catalogVersions[variantId]=(db.catalogVersions[variantId]??0)+1;}
    const operationId=uid();db.idem[`bulk:${idempotencyKey}`]={hash:'',orderId:operationId};return {operationId,updatedCount:body.variantIds.length};
  },'catalog:price'),
  listSerialItems: (storeId,variantId,status) => run(()=>(db.serialItems??[]).filter(s=>s.storeId===storeId&&(!variantId||s.variantId===variantId)&&(!status||s.status===status)),'inventory:read'),
  registerSerialItems: (body) => run(()=>{db.serialItems??=[];const available=stock(body.storeId,body.variantId).onHand,active=db.serialItems.filter(s=>s.storeId===body.storeId&&s.variantId===body.variantId&&['in_stock','repair','returned'].includes(s.status)).length;if(active+body.identifiers.length>available)fail(409,'SERIAL_STOCK_MISMATCH','Identifiers cannot exceed on-hand stock.');const now=new Date().toISOString();for(const identifier of body.identifiers){if(db.serialItems.some(s=>s.identifier.toUpperCase()===identifier.toUpperCase()))fail(409,'CONFLICT','Identifier already exists.');db.serialItems.push({id:uid(),storeId:body.storeId,variantId:body.variantId,kind:body.kind,identifier,status:'in_stock',warrantyMonths:body.warrantyMonths,note:body.note??null,receivedAt:now,soldOrderId:null,soldAt:null,warrantyExpiresAt:null});}const found=findVariant(body.variantId);if(found)found.v.trackingMode='serial';},'inventory:write'),
  updateSerialItem: (idv,body) => run(()=>{const item=db.serialItems?.find(s=>s.id===idv)??fail(404,'NOT_FOUND','Serial item not found.');if(item.status==='sold'&&body.status==='in_stock')fail(409,'SERIAL_RETURN_REQUIRED','Return through the order workflow.');if(body.status)item.status=body.status;if(body.note!==undefined)item.note=body.note;},'inventory:write'),
  updateVariantTrackingMode: (idv,mode) => run(()=>{const found=findVariant(idv)??fail(404,'NOT_FOUND','Variant not found.');if(mode==='none'&&db.serialItems?.some(s=>s.variantId===idv&&s.status!=='retired'))fail(409,'SERIAL_TRACKING_IN_USE','Retire serials first.');found.v.trackingMode=mode;},'inventory:write'),
  listInventoryBatches: (storeId,variantId) => run(()=>(db.inventoryBatches??[]).filter(b=>b.storeId===storeId&&(!variantId||b.variantId===variantId)).sort((a,b)=>(a.expiryAt??'9999').localeCompare(b.expiryAt??'9999')),'inventory:read'),
  registerInventoryBatch: body => run(()=>{db.inventoryBatches??=[];const assigned=db.inventoryBatches.filter(b=>b.storeId===body.storeId&&b.variantId===body.variantId).reduce((n,b)=>n+b.quantity,0);if(assigned+body.quantity>stock(body.storeId,body.variantId).onHand)fail(409,'BATCH_STOCK_MISMATCH','Batch quantities cannot exceed on-hand stock.');const found=findVariant(body.variantId)??fail(404,'NOT_FOUND','Variant not found.');if(found.v.trackingMode==='serial')fail(409,'TRACKING_MODE_CONFLICT','Serial and batch tracking cannot be combined.');db.inventoryBatches.push({id:uid(),...body,expiryAt:body.expiryAt?new Date(body.expiryAt*1000).toISOString():null,status:'active',note:body.note??null,receivedAt:new Date().toISOString()});found.v.batchTracking=true;},'inventory:write'),
  updateInventoryBatch: (idv,body) => run(()=>{const batch=db.inventoryBatches?.find(b=>b.id===idv)??fail(404,'NOT_FOUND','Batch not found.');if(body.status)batch.status=body.status;if(body.expiryAt!==undefined)batch.expiryAt=body.expiryAt?new Date(body.expiryAt*1000).toISOString():null;if(body.note!==undefined)batch.note=body.note;},'inventory:write'),
  updateVariantBatchTracking: (idv,enabled) => run(()=>{const found=findVariant(idv)??fail(404,'NOT_FOUND','Variant not found.');if(enabled&&found.v.trackingMode==='serial')fail(409,'TRACKING_MODE_CONFLICT','Serial and batch tracking cannot be combined.');found.v.batchTracking=enabled;},'inventory:write'),
  updateVariantMeasurement: (idv,body) => run(()=>{const found=findVariant(idv)??fail(404,'NOT_FOUND','Variant not found.');const onHand=db.inventory.filter(i=>i.variantId===idv).reduce((n,i)=>n+i.onHand,0);if(onHand!==0&&(found.v.measurementMode??'unit')!==body.mode)fail(409,'MEASUREMENT_STOCK_EXISTS','Change measurement only when stock is zero.');if(body.mode==='weighted'&&(found.v.trackingMode==='serial'||found.v.batchTracking))fail(409,'TRACKING_MODE_CONFLICT','Weighted products cannot use serial or batch tracking.');Object.assign(found.v,body.mode==='weighted'?{measurementMode:'weighted' as const,unit:body.unit,quantityScale:1000,priceBasisQuantity:1000,quantityStep:body.quantityStep,scalePlu:body.scalePlu}:{measurementMode:'unit' as const,unit:'pcs',quantityScale:1,priceBasisQuantity:1,quantityStep:1,scalePlu:null});},'catalog:write'),
  listBundles: () => run(()=>db.bundles??=[],'catalog:read'),
  updateBundle: (idv,components) => run(()=>{const found=findVariant(idv)??fail(404,'NOT_FOUND','Bundle not found.');if(stock(db.stores[0]!.id,idv).onHand!==0)fail(409,'BUNDLE_STOCK_EXISTS','Bundle stock must be zero.');if(new Set(components.map(c=>c.variantId)).size!==components.length||components.some(c=>c.variantId===idv))fail(422,'INVALID_BUNDLE_COMPONENT','Invalid bundle components.');const rows=components.map(c=>{const hit=findVariant(c.variantId)??fail(404,'NOT_FOUND','Component not found.');if(!hit.v.trackStock||hit.v.isBundle||hit.v.trackingMode==='serial'||hit.v.batchTracking||hit.v.measurementMode==='weighted')fail(422,'INVALID_BUNDLE_COMPONENT','Component is not eligible.');return {...c,productName:hit.p.name,variantName:hit.v.name,sku:hit.v.sku};});found.v.isBundle=true;found.v.trackStock=false;const definition:BundleDefinition={variantId:idv,productName:found.p.name,variantName:found.v.name,sku:found.v.sku,priceMinor:found.v.priceMinor,components:rows};db.bundles??=[];db.bundles=db.bundles.filter(b=>b.variantId!==idv);db.bundles.push(definition);return definition;},'catalog:write'),
  disableBundle: idv => run(()=>{const found=findVariant(idv)??fail(404,'NOT_FOUND','Bundle not found.');db.bundles=(db.bundles??[]).filter(b=>b.variantId!==idv);found.v.isBundle=false;found.v.trackStock=true;},'catalog:write'),
  adjustInventory: (body, key) => run(() => {
    const prior = db.idem[`adj:${key}`];
    if (prior) return stock(body.storeId, body.variantId);
    if (body.delta === 0) fail(422, 'VALIDATION_ERROR', 'Adjustment cannot be zero', [{ path: ['delta'], message: 'Enter a non-zero quantity' }]);
    if (stock(body.storeId, body.variantId).onHand + body.delta < 0) fail(409, 'STOCK_CONFLICT', 'Stock cannot go negative');
    move(body.storeId, body.variantId, body.delta, body.reason, undefined, body.note, body.unitCostMinor,body.totalCostMinor);
    db.idem[`adj:${key}`] = { hash: '', orderId: '' };
    return stock(body.storeId, body.variantId);
  }, 'inventory:write'),
  revalueInventory: (body) => run(() => {
    if (!can(db.role, 'catalog:price')) fail(403, 'FORBIDDEN', 'Only owners or managers can revalue inventory cost.');
    const s = stock(body.storeId, body.variantId);
    const oldTotal = s.totalCostMinor ?? 0;
    const costDelta = s.onHand > 0 ? (s.onHand * body.newUnitCostMinor) - oldTotal : 0;
    move(body.storeId, body.variantId, 0, 'revaluation', undefined, body.reason, body.newUnitCostMinor, costDelta);
    addAudit('inventory.revalued', body.variantId, { ...body, costDeltaMinor: costDelta });
    return { ...s };
  }, 'inventory:write'),
  createTransfer: (body, key) => run(() => {
    db.transfers ??= [];
    db.transferCosts ??= {};
    const prior = db.idem[`xfer:${key}`];
    if (prior) return db.transfers.find((t) => t.id === prior.orderId)!;
    if (body.fromStoreId === body.toStoreId) fail(422, 'VALIDATION_ERROR', 'Choose two different stores');
    for (const l of body.lines) if (stock(body.fromStoreId, l.variantId).onHand < l.quantity) fail(409, 'STOCK_CONFLICT', 'Not enough stock at the source store');
    const t: Transfer = { id: uid(), fromStoreId: body.fromStoreId, toStoreId: body.toStoreId, status: 'in_transit', lines: body.lines, createdAt: new Date().toISOString() };
    const lineCostMap: Record<string, { unitCostMinor: number; totalCostMinor: number }> = {};
    for (const l of body.lines) {
      const m = move(body.fromStoreId, l.variantId, -l.quantity, 'transfer_sent', t.id.slice(0, 8));
      lineCostMap[l.variantId] = { unitCostMinor: m.unitCostMinor, totalCostMinor: -m.costDeltaMinor };
    }
    db.transferCosts[t.id] = lineCostMap;
    db.transfers.unshift(t); db.idem[`xfer:${key}`] = { hash: '', orderId: t.id };
    return t;
  }, 'inventory:write'),
  receiveTransfer: (idv) => run(() => {
    const t = db.transfers?.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Transfer not found');
    if (t.status === 'received') return t;
    const lineCostMap = db.transferCosts?.[t.id] ?? {};
    for (const l of t.lines) {
      const lc = lineCostMap[l.variantId];
      move(t.toStoreId, l.variantId, l.quantity, 'transfer_received', t.id.slice(0, 8), undefined, lc?.unitCostMinor, lc?.totalCostMinor);
    }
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
    const cashIn = orders.flatMap((o) => o.payments).filter((p) => p.method === 'cash').reduce((a, p) => a + p.amountMinor, 0);
    const byTender = (['cash', 'external_card', 'manual_upi'] as TenderMethod[]).map((method) => ({ method, amountMinor: orders.flatMap((o) => o.payments).filter((p) => p.method === method).reduce((a, p) => a + p.amountMinor, 0) }));
    s.closedAt = new Date().toISOString(); s.countedCashMinor = body.countedCashMinor; s.expectedCashMinor = s.openingCashMinor + cashIn + (db.cashMovements?.[s.id] ?? 0); s.varianceMinor = body.countedCashMinor - s.expectedCashMinor;
    const movementTotal=db.cashMovements?.[s.id]??0;
    s.summary = { orderCount: orders.length, totalMinor: orders.reduce((a, o) => a + o.totalMinor, 0), byTender,
      cashSalesMinor:cashIn,cashInMinor:Math.max(0,movementTotal),cashOutMinor:Math.max(0,-movementTotal),
      cashRefundMinor:0,cashMovementCount:movementTotal===0?0:1,closeAuditCount:1,cashSnapshotDriftMinor:0 };
    if(body.idempotencyKey)demoCloseKeys.set(idv,{key:body.idempotencyKey,hash});
    return s;
  }, 'register:close'),
  checkout: (body: CheckoutBody) => run(() => {
    const tenders = body.tenders?.length ? body.tenders : [body.tender];
    const hash = JSON.stringify({ l: body.lines, t: tenders, s: body.registerSessionId, c: body.customerId ?? null, e:body.expectedPayableMinor });
    const prior = db.idem[body.idempotencyKey];
    if (prior) {
      if (prior.hash !== hash) fail(409, 'DUPLICATE_IDEMPOTENCY_CONFLICT', 'This idempotency key was used with a different request.');
      return toReceipt(db.orders.find((o) => o.id === prior.orderId)!);
    }
    const session = db.sessions.find((s) => s.id === body.registerSessionId) ?? fail(409, 'SESSION_CLOSED', 'No such open register session');
    if (session.closedAt) fail(409, 'SESSION_CLOSED', 'Register session is closed');
    const hasDiscount = body.lines.some((l) => (l.discountMinor ?? 0) > 0);
    if (hasDiscount && !can(db.role, 'sales:refund')) {
      const tok = body.overrideToken ?? fail(403, 'MANAGER_APPROVAL_REQUIRED', 'Cashiers require manager approval for discounts.');
      if (!demoOverrides.has(tok)) fail(403, 'MANAGER_APPROVAL_REQUIRED', 'Cashiers require manager approval for discounts.');
      demoOverrides.delete(tok);
    }
    const requested=body.lines.flatMap(l=>l.serialItemIds??[]);
    if(new Set(requested).size!==requested.length)fail(422,'DUPLICATE_SERIAL','Each exact unit may be sold once.');
    for(const l of body.lines){const hit=findVariant(l.variantId),ids=l.serialItemIds??[];
     if((hit?.v.trackingMode==='serial'?ids.length!==l.quantity:ids.length>0))fail(422,'SERIAL_REQUIRED','Scan each exact unit.');
     if(ids.some(id=>!db.serialItems?.some(s=>s.id===id&&s.variantId===l.variantId&&s.storeId===session.storeId&&s.status==='in_stock')))fail(409,'SERIAL_UNAVAILABLE','Exact unit unavailable.');
    }
    const catalogMap = new Map<string, SaleVariant>();
    for (const { p, v } of allVariants()) {
      if (!p.active) continue;
      catalogMap.set(v.id, {
        id: v.id, name: v.name === 'Default' ? p.name : `${p.name} — ${v.name}`, sku: v.sku,
        priceMinor: v.priceMinor, costMinor: v.costMinor ?? 0, taxRateBps: v.taxRateBps ?? 0,
        taxMode: v.taxMode ?? 'exclusive', available: v.trackStock && !v.allowBackorder ? stock(session.storeId, v.id).onHand : 1_000_000,
        trackStock: v.trackStock && !v.allowBackorder, currency: v.currency,
        priceBasisQuantity: v.priceBasisQuantity, quantityScale: v.quantityScale, quantityStep: v.quantityStep, unit: v.unit,
      });
    }
    let quoted: ReturnType<typeof quoteSale>;
    try { quoted = quoteSale(body.lines, catalogMap, tenders, { cashRoundingMinor: db.org.cashRoundingMinor ?? 0 }); }
    catch (e) {
      const msg = e instanceof Error ? e.message : 'Invalid checkout';
      if (msg.includes('INSUFFICIENT_STOCK')) {
        const conflicts = body.lines.filter((l) => { const c = catalogMap.get(l.variantId); return c && c.trackStock && c.available < l.quantity; })
          .map((l) => ({ variantId: l.variantId, name: catalogMap.get(l.variantId)?.name ?? 'Item', available: catalogMap.get(l.variantId)?.available ?? 0 }));
        fail(409, 'STOCK_CONFLICT', 'Insufficient stock', conflicts);
      }
      fail(422, 'TENDER_MISMATCH', msg);
    }
    if(body.expectedPayableMinor!==undefined&&body.expectedPayableMinor!==quoted!.totals.totalMinor)
      fail(409,'PAYABLE_CHANGED','The payable amount changed. Verify any payment already received before creating a new sale.');
    db.seq += 1;
    const store = db.stores.find((s) => s.id === session.storeId);
    const fy = fiscalYearCode(Math.floor(Date.now() / 1000), db.org.fiscalYearStartMonth ?? 4, store?.timezone ?? 'Asia/Kolkata');
    const orderNum = formatOrderNumber(fy, store?.code || store?.name || 'DEMO', db.seq - 1000);
    const lines = quoted!.lines.map((l,i) => ({
      id: uid(), variantId: l.variantId, name: l.nameSnapshot, sku: l.skuSnapshot ?? '',
      quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor,
      taxMinor: l.taxMinor, totalMinor: l.totalMinor, taxMode: l.taxMode, taxableMinor: l.taxableMinor, returnedQuantity: 0,
      quantityScale:l.quantityScale,priceBasisQuantity:l.priceBasisQuantity,unit:l.unitSnapshot,
      bundleComponents:db.bundles?.find(b=>b.variantId===l.variantId)?.components.map(c=>({...c,quantityPerBundle:c.quantity,totalQuantity:c.quantity*l.quantity})),
      serials:(body.lines[i]?.serialItemIds??[]).map(id=>{const s=db.serialItems!.find(s=>s.id===id)!;return {id,identifier:s.identifier,kind:s.kind,status:'sold' as const,warrantyExpiresAt:s.warrantyMonths?new Date(Date.now()+s.warrantyMonths*30*86400000).toISOString():null};}),
    }));
    const order: Order = {
      id: uid(), number: orderNum, orderNumber: orderNum, storeId: session.storeId, registerSessionId: session.id,
      createdAt: new Date().toISOString(), status: 'completed', currency: db.org.currency,
      subtotalMinor: quoted!.totals.subtotalMinor, discountMinor: quoted!.totals.discountMinor,
      taxMinor: quoted!.totals.taxMinor, roundingMinor: quoted!.roundingMinor, totalMinor: quoted!.totals.totalMinor,
      customerId: body.customerId ?? null,
      customerName: db.customers.find((c) => c.id === body.customerId)?.name ?? null,
      customerTaxId: db.customers.find((c) => c.id === body.customerId)?.taxId ?? null,
      cashier: 'Demo user',
      paymentMethods: quoted!.appliedPayments.map((p) => p.method),
      lines,
      payments: quoted!.appliedPayments.map((p) => ({
        id: uid(), method: p.method, amountMinor: p.amountMinor, changeMinor: p.changeMinor,
        reference: p.reference, confirmedBy: 'cashier',
      })),
    };
    let orderCostTotal = 0;
    const itemCosts: Record<string, number> = {};
    for (const l of lines) {
      const hit = findVariant(l.variantId)!;
      const bundle=db.bundles?.find(b=>b.variantId===l.variantId);
      if(bundle){let cost=0;for(const component of bundle.components){const m=move(session.storeId,component.variantId,-component.quantity*l.quantity,'bundle_sale',order.number);cost+=-m.costDeltaMinor;}orderCostTotal+=cost;itemCosts[l.id]=cost;}
      else if (hit.v.trackStock) {
        const m = move(session.storeId, l.variantId, -l.quantity, 'sale', order.number);
        orderCostTotal += -m.costDeltaMinor;
        itemCosts[l.id] = -m.costDeltaMinor;
      } else {
        const c = costOf(hit.v.id, l.quantity);
        orderCostTotal += c;
        itemCosts[l.id] = c;
      }
    }
    db.orderCogs ??= {};
    db.orderCogs[order.id] = { total: orderCostTotal, items: itemCosts };
    for(const l of lines)for(const serial of l.serials){const s=db.serialItems!.find(s=>s.id===serial.id)!;s.status='sold';s.soldOrderId=order.id;s.soldAt=order.createdAt;s.warrantyExpiresAt=serial.warrantyExpiresAt;}
    db.orders.unshift(order);
    db.idem[body.idempotencyKey] = { hash, orderId: order.id };
    return toReceipt(order);
  }, 'sales:create'),
  listOrders: (p) => run(() => filterOrders(p), 'sales:read'),
  listOrdersPage: (p) => run(() => {
    const all = filterOrders(p), start = Number(p.cursor ?? 0) || 0, limit = p.limit ?? 50;
    const rows = all.slice(start, start + limit);
    return { rows, cursor: start + limit < all.length ? String(start + limit) : null };
  }, 'sales:read'),
  getOrder: (idv) => run(() => db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found'), 'sales:read'),
  getReceipt: (idv) => run(() => toReceipt(db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found')), 'sales:read'),
  returnOrder: (idv, body: ReturnBody) => run(() => {
    const order = db.orders.find((o) => o.id === idv) ?? fail(404, 'NOT_FOUND', 'Order not found');
    const key = `ret:${body.idempotencyKey}`;
    if (db.idem[key]) return order;
    for (const rl of body.lines) {
      const line = order.lines.find((l) => l.id === rl.orderLineId) ?? fail(422, 'VALIDATION_ERROR', 'Unknown line');
      const ids=rl.serialItemIds??[];if(line.serials?.length?ids.length!==rl.quantity:ids.length>0)fail(422,'RETURN_SERIAL_REQUIRED','Select exact original units.');if(new Set(ids).size!==ids.length||ids.some(id=>!line.serials?.some(s=>s.id===id&&s.status==='sold')||!db.serialItems?.some(s=>s.id===id&&s.soldOrderId===order.id&&s.status==='sold')))fail(409,'SERIAL_UNAVAILABLE','Exact unit not eligible.');
      if (rl.quantity <= 0 || rl.quantity > line.quantity - (line.returnedQuantity ?? 0)) fail(422, 'RETURN_EXCEEDS_SOLD', 'Return quantity exceeds what was sold.', [{ path: ['lines'], message: 'Too many units' }]);
    }
    let refund = 0;
    let cogsReversedTotal = 0;
    const byVariant: Record<string, number> = {};
    const orderCostRec = db.orderCogs?.[order.id];
    for (const rl of body.lines) {
      const line = order.lines.find((l) => l.id === rl.orderLineId)!;
      const before = line.returnedQuantity ?? 0;
      line.returnedQuantity = before + rl.quantity;
      for(const id of rl.serialItemIds??[]){const s=db.serialItems!.find(s=>s.id===id)!;s.status=(rl.restock??body.restock)?'in_stock':'returned';const old=line.serials!.find(s=>s.id===id)!;old.status='returned';}
      refund += Math.round(line.totalMinor * rl.quantity / line.quantity);
      const lineTotalCogs = orderCostRec?.items[line.id] ?? costOf(line.variantId, line.quantity);
      const rev = allocateReturnCogs(lineTotalCogs, line.quantity, before, rl.quantity);
      if (rl.restock ?? body.restock) {
        cogsReversedTotal += rev;
        if(line.bundleComponents?.length){for(const component of line.bundleComponents){const quantity=component.quantityPerBundle*rl.quantity,cost=findVariant(component.variantId)?.v.costMinor??0,total=cost*quantity;byVariant[component.variantId]=(byVariant[component.variantId]??0)+total;move(order.storeId,component.variantId,quantity,'bundle_return',order.number,undefined,cost,total);}}
        else{byVariant[line.variantId] = (byVariant[line.variantId] ?? 0) + rev;const unit = rev > 0 ? Math.round(rev / rl.quantity) : 0;move(order.storeId, line.variantId, rl.quantity, 'return', order.number, undefined, unit, rev);}
      }
    }
    if (cogsReversedTotal > 0) {
      db.returnCogs ??= {};
      db.returnCogs[order.storeId] ??= [];
      db.returnCogs[order.storeId]!.push({ amountReversed: cogsReversedTotal, storeId: order.storeId, createdAt: new Date().toISOString(), byVariant });
    }
    order.status = order.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity) ? 'returned' : 'partially_returned';
    order.payments.push({ id: uid(), method: body.refundTender, amountMinor: -refund, confirmedBy: 'cashier' });
    db.idem[key] = { hash: '', orderId: order.id };
    return order;
  }, 'sales:refund'),
  reportSummary: (p) => run(() => {
    const startMs = dayStart(p.from), endMs = dayStart(p.to) + 86_400_000;
    const inRange = db.orders.filter((o) => o.storeId === p.storeId && new Date(o.createdAt).getTime() >= startMs && new Date(o.createdAt).getTime() < endMs);
    const gross = inRange.reduce((a, o) => a + o.totalMinor, 0);
    const taxMinor = inRange.reduce((a, o) => a + o.taxMinor, 0);
    const refunds = inRange.flatMap((o) => o.payments).filter((x) => x.amountMinor < 0).reduce((a, x) => a - x.amountMinor, 0);
    const netSalesMinor = gross - refunds;
    const grossCogsMinor = inRange.reduce((a, o) => {
      const rec = db.orderCogs?.[o.id];
      if (rec) return a + rec.total;
      return a + o.lines.reduce((s, l) => s + costOf(l.variantId, l.quantity), 0);
    }, 0);
    const restockedCogsMinor = (db.returnCogs?.[p.storeId] ?? [])
      .filter((r) => new Date(r.createdAt).getTime() >= startMs && new Date(r.createdAt).getTime() < endMs)
      .reduce((a, r) => a + r.amountReversed, 0);
    const netCogsMinor = Math.max(0, grossCogsMinor - restockedCogsMinor);
    const refundedTaxMinor = inRange.reduce((a, o) => a + o.lines.reduce((x, l) => x + (l.quantity ? Math.round(l.taxMinor * (l.returnedQuantity ?? 0) / l.quantity) : 0), 0), 0);
    const netTaxMinor = taxMinor - refundedTaxMinor;
    const netRevenueExclTaxMinor = netSalesMinor - netTaxMinor;
    const grossProfitMinor = netRevenueExclTaxMinor - netCogsMinor;
    const shrinkageReasons = new Set(['damaged', 'lost', 'stocktake', 'correction', 'revaluation']);
    const shrinkageMinor = db.movements
      .filter((m) => m.storeId === p.storeId && shrinkageReasons.has(m.reason) && new Date(m.createdAt).getTime() >= startMs && new Date(m.createdAt).getTime() < endMs)
      .reduce((a, m) => a - (m.costDeltaMinor ?? 0), 0);
    const byDayMap = new Map<string, { amountMinor: number; cogsMinor: number; orderCount: number }>();
    for (const o of inRange) {
      const d = o.createdAt.slice(0, 10);
      const cur = byDayMap.get(d) ?? { amountMinor: 0, cogsMinor: 0, orderCount: 0 };
      const c = db.orderCogs?.[o.id]?.total ?? o.lines.reduce((s, l) => s + costOf(l.variantId, l.quantity), 0);
      cur.amountMinor += o.totalMinor;
      cur.orderCount += 1;
      cur.cogsMinor += c;
      byDayMap.set(d, cur);
    }
    const tenders: TenderMethod[] = ['cash', 'external_card', 'manual_upi'];
    return {
      currency: db.org.currency, grossSalesMinor: gross, netSalesMinor, orderCount: inRange.length,
      averageOrderMinor: inRange.length ? Math.round(gross / inRange.length) : 0, refundsMinor: refunds,
      taxMinor, netTaxMinor, netRevenueExclTaxMinor,
      grossCogsMinor, restockedCogsMinor, netCogsMinor, cogsMinor: netCogsMinor,
      grossProfitMinor, grossMarginMinor: grossProfitMinor,
      grossMarginBps: calculateMarginBps(netRevenueExclTaxMinor, netCogsMinor),
      shrinkageMinor, discountMinor: inRange.reduce((a, o) => a + o.discountMinor, 0),
      refundCount: inRange.flatMap((o) => o.payments).filter((x) => x.amountMinor < 0).length,
      byTender: tenders.map((method) => { const ps = inRange.flatMap((o) => o.payments).filter((x) => x.method === method && x.amountMinor > 0); return { method, amountMinor: ps.reduce((a, x) => a + x.amountMinor, 0), count: ps.length }; }),
      byDay: [...byDayMap.entries()].sort().map(([date, val]) => ({ date, ...val })),
    } satisfies ReportSummary;
  }, 'reports:read'),
  reportProducts: (p) => run(() => {
    const startMs = dayStart(p.from), endMs = dayStart(p.to) + 86_400_000;
    const map = new Map<string, { variantId: string; name: string; sku: string; quantity: number; revenueMinor: number; taxMinor: number; cogsMinor: number }>();
    for (const o of db.orders.filter((x) => x.storeId === p.storeId && new Date(x.createdAt).getTime() >= startMs && new Date(x.createdAt).getTime() < endMs)) {
      for (const l of o.lines) {
        const cur = map.get(l.variantId) ?? { variantId: l.variantId, name: l.name, sku: l.sku, quantity: 0, revenueMinor: 0, taxMinor: 0, cogsMinor: 0 };
        cur.quantity += l.quantity;
        cur.revenueMinor += l.totalMinor;
        cur.taxMinor += l.taxMinor;
        cur.cogsMinor += db.orderCogs?.[o.id]?.items[l.id] ?? (costOf(l.variantId, l.quantity));
        map.set(l.variantId, cur);
      }
    }
    return [...map.values()].map((r) => {
      const exTax = r.revenueMinor - r.taxMinor;
      return {
        variantId: r.variantId, name: r.name, sku: r.sku, quantity: r.quantity, revenueMinor: r.revenueMinor,
        cogsMinor: r.cogsMinor, grossProfitMinor: exTax - r.cogsMinor, marginBps: calculateMarginBps(exTax, r.cogsMinor),
      };
    }).sort((a, b) => b.revenueMinor - a.revenueMinor);
  }, 'reports:read'),
  reportValuation: (p) => run((): ValuationSummary => {
    const search = (p?.search ?? '').trim().toLowerCase();
    const rows = db.inventory
      .filter((i) => (!p?.storeId || i.storeId === p.storeId) && i.onHand > 0)
      .map((i) => {
        const s = stock(i.storeId, i.variantId);
        const found = findVariant(i.variantId);
        const store = db.stores.find((st) => st.id === i.storeId);
        const cat = db.categories.find((c) => c.id === found?.p.categoryId);
        const totalCostMinor = s.totalCostMinor ?? 0;
        const priceMinor = found?.v.priceMinor ?? 0;
        const retailValueMinor = Math.round(s.onHand * priceMinor / basisOf(found?.v));
        return {
          storeId: i.storeId,
          storeName: store?.name ?? 'Store',
          variantId: i.variantId,
          productName: found?.p.name ?? 'Product',
          variantName: found?.v.name ?? 'Default',
          sku: found?.v.sku ?? null,
          categoryId: found?.p.categoryId ?? null,
          categoryName: cat?.name ?? 'Uncategorized',
          onHand: s.onHand,
          avgCostMinor: s.avgCostMinor ?? 0,
          totalCostMinor,
          priceMinor,
          retailValueMinor,
          potentialProfitMinor: retailValueMinor - totalCostMinor,
          marginBps: calculateMarginBps(retailValueMinor, totalCostMinor),
        };
      })
      .filter((r) => (!p?.categoryId || r.categoryId === p.categoryId) && (!search || `${r.productName} ${r.variantName} ${r.sku ?? ''}`.toLowerCase().includes(search)))
      .sort((a, b) => b.totalCostMinor - a.totalCostMinor);
    const catMap = new Map<string, { categoryId: string | null; categoryName: string; units: number; totalCostMinor: number; totalRetailMinor: number }>();
    let totalUnits = 0, totalCostMinor = 0, totalRetailMinor = 0;
    for (const r of rows) {
      totalUnits += r.onHand; totalCostMinor += r.totalCostMinor; totalRetailMinor += r.retailValueMinor;
      const k = r.categoryId ?? '__none';
      const cur = catMap.get(k) ?? { categoryId: r.categoryId, categoryName: r.categoryName ?? 'Uncategorized', units: 0, totalCostMinor: 0, totalRetailMinor: 0 };
      cur.units += r.onHand; cur.totalCostMinor += r.totalCostMinor; cur.totalRetailMinor += r.retailValueMinor;
      catMap.set(k, cur);
    }
    return {
      totalUnits, totalCostMinor, totalRetailMinor, potentialProfitMinor: totalRetailMinor - totalCostMinor,
      marginBps: calculateMarginBps(totalRetailMinor, totalCostMinor),
      byCategory: [...catMap.values()].sort((a, b) => b.totalCostMinor - a.totalCostMinor),
      rows,
    };
  }, 'reports:read'),
  reportCashiers: (p) => run((): CashierReportRow[] => {
    const inRange = db.orders.filter((o) => o.storeId === p.storeId && new Date(o.createdAt).getTime() >= dayStart(p.from) && new Date(o.createdAt).getTime() < dayStart(p.to) + 86_400_000);
    const gross = inRange.reduce((a, o) => a + o.totalMinor, 0);
    const disc = inRange.reduce((a, o) => a + o.discountMinor, 0);
    const refunds = inRange.flatMap((o) => o.payments).filter((x) => x.amountMinor < 0).reduce((a, x) => a - x.amountMinor, 0);
    return inRange.length ? [{ cashierId: DEMO_IDS.user, cashierEmail: 'demo@demo.invalid', orderCount: inRange.length, grossSalesMinor: gross, discountMinor: disc, refundedMinor: refunds, netSalesMinor: gross - refunds }] : [];
  }, 'reports:read'),
  reportCategories: (p) => run(() => R.categories(reportCtx(), p), 'reports:read'),
  reportCustomers: (p) => run(() => R.customers(reportCtx(), p), 'reports:read'),
  reportTaxes: (p) => run(() => R.taxes(reportCtx(), p), 'reports:read'),
  reportCashUp: (p) => run(() => R.cashUp(reportCtx(), p), 'reports:read'),
  reportStockHealth: (p) => run(() => R.stockHealth(reportCtx(), p), 'reports:read'),
  listSavedViews: (scope) => run(() => extras().views.filter((v) => v.scope === scope).sort((a, b) => a.name.localeCompare(b.name))),
  saveView: (body) => run(() => {
    if (!body.name.trim() || body.name.length > 60) fail(422, 'VALIDATION_ERROR', 'Give the view a name of up to 60 characters.');
    return R.demoSaveView(extras(), { ...body, name: body.name.trim() });
  }),
  deleteSavedView: (idv) => run(() => { const e = extras(); e.views = e.views.filter((v) => v.id !== idv); }),
  listReportSchedules: () => run(() => extras().schedules, 'members:manage'),
  createReportSchedule: (body) => run(() => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.recipientEmail)) fail(422, 'VALIDATION_ERROR', 'Enter a valid email address.');
    if (body.frequency === 'weekly' && body.weekday == null) fail(422, 'VALIDATION_ERROR', 'Choose a weekday for a weekly report.');
    const row: import('../types').ReportSchedule = {
      id: uid(), storeId: body.storeId ?? null, storeName: db.stores.find((st) => st.id === body.storeId)?.name ?? null, recipientEmail: body.recipientEmail.toLowerCase(),
      frequency: body.frequency, weekday: body.frequency === 'weekly' ? body.weekday ?? 1 : null, sendHour: body.sendHour, enabled: true, lastRunAt: null, lastStatus: null, createdAt: Math.floor(Date.now() / 1000),
    };
    extras().schedules.unshift(row);
    return row;
  }, 'members:manage'),
  setReportScheduleEnabled: (idv, enabled) => run(() => { const r = extras().schedules.find((x) => x.id === idv) ?? fail(404, 'NOT_FOUND', 'Schedule not found.'); r.enabled = enabled; return r; }, 'members:manage'),
  deleteReportSchedule: (idv) => run(() => { const e = extras(); e.schedules = e.schedules.filter((x) => x.id !== idv); }, 'members:manage'),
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
  uploadLogo: (file) => new Promise<{ id: string; url: string }>((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return reject(new StorefrontApiError('INVALID_MEDIA_TYPE', 'Use a PNG, JPEG or WebP image.', 422));
    if (file.size > 300 * 1024) return reject(new StorefrontApiError('FILE_TOO_LARGE', 'Demo logos are limited to 300 KB (the live limit is 2 MB).', 422));
    const reader = new FileReader();
    reader.onerror = () => reject(new StorefrontApiError('READ_FAILED', 'Could not read that file.', 422));
    reader.onload = () => resolve({ id: 'demo-logo', url: String(reader.result) });
    reader.readAsDataURL(file);
  }),
  removeProductImage: (productId) => run(() => { const p = db.products.find((x) => x.id === productId) ?? fail(404, 'NOT_FOUND', 'Product not found'); p.imageUrl = null; return p; }, 'catalog:write'),
  listSuppliers: () => run(() => db.suppliers ?? [], 'purchasing:read'),
  createSupplier: (body) => run(() => {
    if (body.name.trim().length < 2) fail(422, 'VALIDATION_ERROR', 'Name must be at least 2 characters.', [{ path: ['name'], message: 'Name must be at least 2 characters.' }]);
    db.suppliers ??= []; const x: Supplier = { id: uid(), name: body.name.trim(), email: body.email ?? null, phone: body.phone ?? null, createdAt: new Date().toISOString() }; db.suppliers.push(x); return x;
  }, 'inventory:write'),
  updateSupplier: (id, body) => run(() => { const x = (db.suppliers ?? []).find((y) => y.id === id) ?? fail(404, 'NOT_FOUND', 'Supplier not found.'); Object.assign(x, body); return x; }, 'inventory:write'),
  listPurchaseOrders: () => run((): PurchaseOrderSummary[] => (db.purchaseOrders ?? []).map((po) => ({
    id: po.id, storeId: po.storeId, supplierId: po.supplierId,
    supplierName: (db.suppliers ?? []).find((s) => s.id === po.supplierId)?.name ?? 'Supplier',
    status: po.status, shippingCostMinor: po.shippingCostMinor, otherCostMinor: po.otherCostMinor,
    landedAllocation: po.landedAllocation, createdAt: po.createdAt,
  })), 'purchasing:read'),
  getPurchaseOrder: (id) => run(() => (db.purchaseOrders ?? []).find((p) => p.id === id) ?? fail(404, 'NOT_FOUND', 'Purchase order not found.'), 'purchasing:read'),
  createPurchaseOrder: (body) => run(() => {
    if (!(db.suppliers ?? []).some((s) => s.id === body.supplierId) || !db.stores.some((s) => s.id === body.storeId)) fail(404, 'NOT_FOUND', 'Store or supplier not found.');
    if (new Set(body.items.map((i) => i.variantId)).size !== body.items.length) fail(422, 'DUPLICATE_VARIANT', 'Duplicate purchase-order item.');
    db.purchaseOrders ??= [];
    const shipping = body.shippingCostMinor ?? 0, other = body.otherCostMinor ?? 0, method = body.landedAllocation ?? 'by_value';
    const rawItems = body.items.map((i) => ({ id: uid(), variantId: i.variantId, name: findVariant(i.variantId)?.p.name ?? 'Item', quantity: i.quantity, receivedQuantity: 0, unitCostMinor: i.unitCostMinor }));
    const extraMap = allocateLandedCost(rawItems, shipping + other, method);
    const items = rawItems.map((i) => ({
      ...i,
      landedUnitCostMinor: Math.round(((i.unitCostMinor * i.quantity) + (extraMap.get(i.id) ?? 0)) / Math.max(1, i.quantity)),
    }));
    const po: PurchaseOrderDetail = {
      id: uid(), storeId: body.storeId, supplierId: body.supplierId, status: 'ordered',
      shippingCostMinor: shipping, otherCostMinor: other, landedAllocation: method,
      createdAt: new Date().toISOString(), items,
    };
    db.purchaseOrders.unshift(po); return po;
  }, 'inventory:write'),
  receivePurchaseOrder: (id, body, key) => run(() => {
    db.receipts ??= {};
    if (db.receipts[key]) return;
    const po = (db.purchaseOrders ?? []).find((p) => p.id === id) ?? fail(404, 'NOT_FOUND', 'Purchase order not found.');
    if (!['ordered', 'partial'].includes(po.status)) fail(409, 'INVALID_PURCHASE_STATE', 'Purchase order cannot receive items.');
    for (const r of body.items) { const l = po.items.find((i) => i.id === r.itemId) ?? fail(404, 'NOT_FOUND', 'Purchase-order line not found.'); if (l.receivedQuantity + r.quantity > l.quantity) fail(409, 'PURCHASE_OVER_RECEIPT', 'Receipt exceeds remaining ordered quantity.'); }
    const extraTotal = (po.shippingCostMinor ?? 0) + (po.otherCostMinor ?? 0);
    const extraMap = allocateLandedCost(po.items, extraTotal, po.landedAllocation ?? 'by_value');
    for (const r of body.items) {
      const l = po.items.find((i) => i.id === r.itemId)!;
      const proratedExtra = prorateLineLandedCost(extraMap.get(l.id) ?? 0, l.quantity, l.receivedQuantity, r.quantity);
      const totalCostMinor = (l.unitCostMinor * r.quantity) + proratedExtra;
      const unitCostMinor = Math.round(totalCostMinor / r.quantity);
      l.receivedQuantity += r.quantity;
      move(po.storeId, l.variantId, r.quantity, 'purchase_receipt', po.id.slice(0, 8), undefined, unitCostMinor, totalCostMinor);
      const fv = findVariant(l.variantId);
      if (fv) fv.v.costMinor = unitCostMinor;
    }
    po.status = po.items.every((i) => i.receivedQuantity >= i.quantity) ? 'received' : 'partial';
    db.receipts[key] = po.id;
  }, 'inventory:write'),
  listTransfers: () => run(() => db.transfers ?? [], 'inventory:read'),
  listRegisterSessions: (params) => run(() => {
    const list = [...db.sessions].reverse().filter((s) =>
      (!params?.storeId || s.storeId === params.storeId) &&
      (!params?.registerId || s.registerId === params.registerId) &&
      (!params?.status || (params.status === 'open' ? !s.closedAt : !!s.closedAt))
    ).map((s) => ({
      ...s,
      registerName: db.registers.find((r) => r.id === s.registerId)?.name,
      storeName: db.stores.find((st) => st.id === s.storeId)?.name,
    }));
    return { data: list, page: { cursor: null } };
  }, 'register:open'),
  getSessionSummary: (sessionId) => run(() => {
    const s = db.sessions.find((x) => x.id === sessionId) ?? fail(404, 'NOT_FOUND', 'Session not found');
    const orders = db.orders.filter((o) => o.registerSessionId === s.id);
    const cashIn = orders.flatMap((o) => o.payments).filter((p) => p.method === 'cash').reduce((a, p) => a + p.amountMinor, 0);
    const byTender = (['cash', 'external_card', 'manual_upi'] as TenderMethod[]).map((method) => ({
      method,
      amountMinor: orders.flatMap((o) => o.payments).filter((p) => p.method === method && p.amountMinor > 0).reduce((a, p) => a + p.amountMinor, 0),
    }));
    const entries = db.cashMovementEntries?.[s.id] ?? [];
    const movementIn = entries.filter((m) => m.amountMinor > 0).reduce((a, m) => a + m.amountMinor, 0);
    const movementOut = entries.filter((m) => m.amountMinor < 0).reduce((a, m) => a - m.amountMinor, 0);
    const expected = s.openingCashMinor + cashIn + movementIn - movementOut;
    return {
      ...s,
      registerName: db.registers.find((r) => r.id === s.registerId)?.name,
      storeName: db.stores.find((st) => st.id === s.storeId)?.name,
      expectedCashMinor: s.expectedCashMinor ?? expected,
      summary: s.summary ?? {
        orderCount: orders.length, totalMinor: orders.reduce((a, o) => a + o.totalMinor, 0), byTender,
        cashSalesMinor: cashIn, cashInMinor: movementIn, cashOutMinor: movementOut, cashRefundMinor: 0,
        cashMovementCount: entries.length, closeAuditCount: s.closedAt ? 1 : 0, cashSnapshotDriftMinor: 0,
      },
    };
  }, 'register:close'),
  openCashDrawer: (sessionId, body) => run(() => {
    const s = db.sessions.find((x) => x.id === sessionId && !x.closedAt) ?? fail(409, 'SESSION_CLOSED', 'No open register session');
    addAudit('register.drawer_opened', s.id, { reason: body.reason });
  }, 'register:open'),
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
      .reduce((a,p)=>a+p.amountMinor,0);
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
const demoOverrides=new Set<string>();
export const demoRegistersList = () => db.registers;

/** The merchant side of the demo shop, over the register demo's own state (see shop-admin.ts). */
const shopAdminHost: DemoShopAdminHost = {
  outlet: () => db.profileSlug ?? 'classic',
  variantBySku: (sku) => { const hit = sku ? allVariants().find(({ v }) => v.sku === sku) : undefined; return hit ? { variantId: hit.v.id, trackStock: hit.v.trackStock } : null; },
  onHand: (variantId) => stock(db.stores[0]!.id, variantId).onHand,
  moveStock: (variantId, delta, reason, ref, cost) => move(db.stores[0]!.id, variantId, delta, reason, ref, undefined, cost?.unitCostMinor, cost?.costDeltaMinor),
  costOf,
  addSale: (order, cogs) => { db.orders.unshift(order); db.orderCogs ??= {}; db.orderCogs[order.id] = cogs; },
  nextOrderNumber: () => {
    db.seq += 1;
    const store = db.stores[0];
    const fy = fiscalYearCode(Math.floor(Date.now() / 1000), db.org.fiscalYearStartMonth ?? 4, store?.timezone ?? 'Asia/Kolkata');
    return formatOrderNumber(fy, store?.code || store?.name || 'DEMO', db.seq - 1000);
  },
  newId: uid,
  currency: () => db.org.currency,
  storeId: () => db.stores[0]!.id,
  get reserved() { return (db.shopReserved ??= {}); },
  get idem() { return (db.shopIdem ??= {}); },
  audit: addAudit,
};
const shopAdmin = createDemoShopAdmin(shopAdminHost);
/** Same methods as the live shop-order endpoints, each run as one load-mutate-save step like every other demo call. */
type ShopCore = typeof shopAdmin.core;
const shopCall = <K extends keyof ShopCore>(name: K) => (...args: Parameters<ShopCore[K]>): Promise<ReturnType<ShopCore[K]>> =>
  run(() => (shopAdmin.core[name] as (...a: unknown[]) => ReturnType<ShopCore[K]>)(...args), 'shop:manage');
export const demoShopAdmin = {
  syncReservations: shopAdmin.syncReservations,
  getSettings: shopCall('getSettings'), saveSettings: shopCall('saveSettings'), listOrders: shopCall('listOrders'),
  getOrder: shopCall('getOrder'), setStatus: shopCall('setStatus'), cancel: shopCall('cancel'), confirmPayment: shopCall('confirmPayment'),
};

// Demo-only simulation hooks (never present in live mode: this module is only loaded after explicit demo opt-in).
if (typeof window !== 'undefined') (window as unknown as { __storefrontDemo?: typeof demoControls }).__storefrontDemo = demoControls;

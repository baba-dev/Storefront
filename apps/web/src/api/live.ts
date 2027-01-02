import { apiRequest, StorefrontApiError } from '../lib/api';
import { derivePasswordKey } from '../lib/passwordKdf';
import type {
  Api, AuditLogEntry, CashUpReport, CashUpRow, CategoryReportRow, CustomerReport, ReportSchedule, SavedView, StockHealth, TaxReport, BulkBarcodeResult, CashierReportRow, CatalogBulkEdit, CatalogBulkPreviewRow, Category, CheckoutBody, Customer, ExistingSkuMode, ImportStockMode, ImportCommitResult, ImportPreview, ImportRequest, InventoryCount, InventoryItem, InventoryMovement, Me, One, Order, Organization, Page, Product, ReorderSuggestion,
  ProductReportRow, Receipt, Register, RegisterBootstrap, RegisterSession, ReportSummary, ReturnBody, SerialItem, InventoryBatch, BundleDefinition, Store, TeamMember, TeamOperator, Transfer, ValuationSummary, Variant, WooEvent, WooStatus, PlanSummary, CashMovement, Supplier, PurchaseOrderSummary, PurchaseOrderDetail,
} from './types';
import { checkoutRequestSchema, checkoutQuoteRequestSchema, type CheckoutQuote, type CheckoutQuoteRequest, type AuthSession as ServerSession, type CatalogImportProductInput, type ProductSummary as ServerProduct, type Variant as ServerVariant, type StockBalance as ServerBalance, type SaleReceipt as ServerReceipt } from '@storefront/contracts';
import type { ShopOrderStatusValue, ShopSettings, ShopSettingsInput } from '@storefront/contracts';
import type { CustomerWallet, CreditLiability, WalletAdjustment, WalletRules, WalletBalance } from '@storefront/contracts';
import type { AdminShopOrderDetail, AdminShopOrderPage, ConfirmPaymentMethod } from '../features/shop/shop-admin-types';
import { chunkCatalogProducts, mergeImportPreview, parseImportRequest } from './catalog-import';
import { mediaUrl, activeStore, activeRegister, normalizeAudit, normalizeMe, normalizeProduct, normalizeVariant, normalizeInventory, normalizeMovement, normalizeCustomer, normalizeOrder, normalizeReceipt, normalizeSummary, normalizeProductReport, normalizeSession, normalizeMember, normalizeWoo, normalizeWooEvent, iso } from './compat';

/** CSRF token lives in module memory only; never in localStorage/sessionStorage. */
let csrfToken: string | undefined;
let onUnauthorized: (() => void) | null = null;
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };

const qs = (params: Record<string, string | number | null | undefined>): string => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
};

async function call<T>(path: string, opts: { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; json?: unknown; idempotencyKey?: string; signal?: AbortSignal } = {}): Promise<T> {
  const mutating = (opts.method ?? 'GET') !== 'GET';
  try {
    return await apiRequest<T>(path, { ...opts, csrfToken: mutating ? csrfToken : undefined });
  } catch (error) {
    if (error instanceof StorefrontApiError && error.status === 401 && !path.startsWith('/api/v1/auth/')) onUnauthorized?.();
    throw error;
  }
}
const one = async <T>(path: string, opts?: Parameters<typeof call>[1]): Promise<T> => (await call<One<T>>(path, opts)).data;
const many = async <T>(path: string): Promise<T[]> => (await call<Page<T>>(path)).data;

async function allPages<T>(path: string, params: Record<string, string | number | null | undefined>): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i += 1) {
    const res: Page<T> = await call<Page<T>>(`${path}${qs({ ...params, cursor })}`);
    out.push(...res.data);
    cursor = res.page?.cursor ?? null;
    if (!cursor) break;
  }
  return out;
}

const adoptMe = async (raw: Me | ServerSession): Promise<Me> => {
  csrfToken = raw.csrfToken ?? csrfToken;
  if ('user' in raw) return raw;
  const [org, stores] = await Promise.all([
    one<Organization>('/api/v1/organization'),
    many<Store>('/api/v1/stores'),
  ]);
  return normalizeMe(raw, { ...org, locale: org.locale ?? 'en-IN' }, stores.map(activeStore));
};
const unsupported = (feature: string): never => {
  throw new StorefrontApiError('UNSUPPORTED_FEATURE', feature + ' is not supported by the current commerce API.', 501);
};

type ArrayTransfer = { id: string; fromStoreId: string; toStoreId: string; variantId: string; quantity: number; lines?: { variantId: string; quantity: number }[]; status: string; createdAt: number };
const asTransfer = (r: ArrayTransfer & { receivedAt?: number | null }): Transfer => ({
  id: r.id, fromStoreId: r.fromStoreId, toStoreId: r.toStoreId,
  lines: r.lines && r.lines.length ? r.lines : [{ variantId: r.variantId, quantity: r.quantity }],
  status: r.status === 'received' ? 'received' : 'in_transit',
  createdAt: iso(r.createdAt), receivedAt: r.receivedAt ? iso(r.receivedAt) : null,
});
type CachedImportChunk = { products: CatalogImportProductInput[]; idempotencyKey: string };
type CachedImport = { chunks: CachedImportChunk[]; storeId?: string; existingSkuMode: ExistingSkuMode;stockMode:ImportStockMode };
const importCache = new Map<string,CachedImport>();
async function hashImportedProducts(products:CatalogImportProductInput[]):Promise<string>{
 const data=new TextEncoder().encode(JSON.stringify(products));
 const result=await crypto.subtle.digest('SHA-256',data);
 return Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,'0')).join('');
}
const reportQuery = (p: { storeId?: string; from?: string; to?: string }) => {
  const parse = (day: string) => { const ms = Date.parse(day + 'T00:00:00Z'); if (!Number.isFinite(ms)) throw new Error('Invalid report date.'); return Math.floor(ms / 1000); };
  const from = p.from ? parse(p.from) : undefined;
  const to = p.to ? parse(p.to) + 86400 : undefined;
  return { storeId: p.storeId, from, to };
};

const orderParams = (p: { storeId?: string; search?: string; status?: string; cashierId?: string; method?: string; minMinor?: number; maxMinor?: number }, range: { from?: number; to?: number }) => ({
  storeId: p.storeId, from: range.from, to: range.to, search: p.search,
  status: p.status && p.status !== 'all' ? p.status : undefined,
  cashierId: p.cashierId, method: p.method && p.method !== 'all' ? p.method : undefined,
  minMinor: p.minMinor, maxMinor: p.maxMinor,
});

export async function fetchCheckoutQuote(body:CheckoutQuoteRequest,signal?:AbortSignal):Promise<CheckoutQuote>{
  checkoutQuoteRequestSchema.parse(body);
  return one<CheckoutQuote>('/api/v1/checkout/quote',{method:'POST',json:body,signal});
}

export const receiptShareApi={
 create:(orderId:string,body:{id:string;kind:'standard'|'gift'})=>one<{id:string;token:string;expiresAt:number}>('/api/v1/orders/'+encodeURIComponent(orderId)+'/receipt-shares',{method:'POST',json:body}),
 revoke:(orderId:string)=>one<{revoked:number}>('/api/v1/orders/'+encodeURIComponent(orderId)+'/receipt-shares/revoke',{method:'POST',json:{}}),
 email:(orderId:string,body:{shareId:string;email:string})=>one<{status:'accepted';alreadyAccepted:boolean}>('/api/v1/orders/'+encodeURIComponent(orderId)+'/receipt-shares/email',{method:'POST',json:body}),
};

export const remoteDisplayApi={
 create:(shiftId:string)=>one<{id:string;token:string;expiresAt:number}>('/api/v1/display-pairs',{method:'POST',json:{shiftId}}),
 publish:(id:string,body:unknown)=>one<{updated:boolean}>('/api/v1/display-pairs/'+encodeURIComponent(id)+'/publish',{method:'POST',json:body}),
 revoke:(id:string)=>one<{revoked:boolean}>('/api/v1/display-pairs/'+encodeURIComponent(id)+'/revoke',{method:'POST',json:{}}),
};
export const liveApi: Api = {
  mode: 'live',
  me: async () => adoptMe(await one<Me | ServerSession>('/api/v1/auth/me')),
  login: async (body) => { await call('/api/v1/auth/login', { method: 'POST', json: { email: body.email, passwordKey: await derivePasswordKey(body.email, body.password) } }); return adoptMe(await one<Me | ServerSession>('/api/v1/auth/me')); },
  register: async (body) => {
    const result = await call<One<{ verificationRequired?: boolean }>>('/api/v1/auth/register', {
      method: 'POST', json: {
        email: body.email, passwordKey: await derivePasswordKey(body.email, body.password),
        organizationName: body.organizationName, storeName: body.organizationName, currency: body.currency ?? 'INR',
      },
    });
    if (result.data.verificationRequired)
      throw new StorefrontApiError('VERIFICATION_REQUIRED', 'Your account was created. Check your email to verify it before signing in.', 202);
    return adoptMe(await one<Me | ServerSession>('/api/v1/auth/me'));
  },
  logout: async () => { try { await call('/api/v1/auth/logout', { method: 'POST' }); } finally { csrfToken = undefined; } },
  requestPasswordReset: async (email) => { await call('/api/v1/auth/forgot-password', { method: 'POST', json: { email } }); },
  resetPassword: async (body) => { await call('/api/v1/auth/reset-password', { method: 'POST', json: { email: body.email, token: body.token, newPasswordKey: await derivePasswordKey(body.email, body.newPassword) } }); },
  verifyEmail: async (body) => { await call('/api/v1/auth/verify-email', { method: 'POST', json: body }); },
  resendVerification: async (email) => { await call('/api/v1/auth/verification/resend', { method: 'POST', json: { email } }); },
  getPlan: () => one<PlanSummary>('/api/v1/billing/plan'),
  getOrganization: async () => ({ ...(await one<Organization>('/api/v1/organization')), locale: 'en-IN' }),
  updateOrganization: async (body) => {
    const current = await one<Organization>('/api/v1/organization');
    if (body.currency && current.currency !== body.currency) unsupported('Changing an existing business currency');
    const payload = {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.defaultTaxRateBps !== undefined ? { defaultTaxRateBps: body.defaultTaxRateBps } : {}),
      ...(body.taxInclusive !== undefined ? { taxInclusive: body.taxInclusive } : {}),
      ...(body.cashRoundingMinor !== undefined ? { cashRoundingMinor: body.cashRoundingMinor } : {}),
      ...(body.receiptHeader !== undefined ? { receiptHeader: body.receiptHeader } : {}),
      ...(body.receiptFooter !== undefined ? { receiptFooter: body.receiptFooter } : {}),
      ...(body.taxId !== undefined ? { taxId: body.taxId } : {}),
      ...(body.receiptTemplate !== undefined ? { receiptTemplate: body.receiptTemplate } : {}),
      ...(body.fiscalYearStartMonth !== undefined ? { fiscalYearStartMonth: body.fiscalYearStartMonth } : {}),
    };
    const updated = await one<Organization>('/api/v1/organization', { method: 'PATCH', json: payload });
    return { ...updated, locale: current.locale ?? 'en-IN' };
  },
  listStores: async () => (await many<Store>('/api/v1/stores')).map(activeStore),
  createStore: async (body) => activeStore(await one<Store>('/api/v1/stores', {
    method: 'POST',
    json: { name: body.name, timezone: body.timezone ?? 'Asia/Kolkata', address: body.address ?? null, code: body.code ?? null },
  })),
  updateStore: async (id, body) => activeStore(await one<Store>('/api/v1/stores/' + id, {
    method: 'PATCH',
    json: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
      ...(body.address !== undefined ? { address: body.address } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.email !== undefined ? { email: body.email } : {}),
      ...(body.website !== undefined ? { website: body.website } : {}),
      ...(body.code !== undefined ? { code: body.code } : {}),
      ...(body.active !== undefined ? { active: body.active } : {}),
    },
  })),
  listRegisters: async () => (await many<Register>('/api/v1/registers')).map(activeRegister),
  createRegister: async (body) => activeRegister(await one<Register>('/api/v1/registers', { method: 'POST', json: body })),
  updateRegister: async (id, body) => activeRegister(await one<Register>('/api/v1/registers/' + id, { method: 'PATCH', json: body })),
  listTeam: async () => (await many<TeamMember>('/api/v1/team')).map(normalizeMember),
  listOperators: async () => (await many<{ id: string; email: string; role: TeamOperator['role']; hasPin: boolean }>('/api/v1/team/operators')).map((o) => ({
    ...o, name: o.email.split('@')[0] ?? o.email,
  })),
  setMyPin: (pin) => one<{ hasPin: boolean }>('/api/v1/team/me/pin', { method: 'POST', json: { pin } }),
  pinSwitch: async (body) => {
    const res = await one<ServerSession>('/api/v1/auth/pin-switch', { method: 'POST', json: body });
    csrfToken = res.csrfToken;
    return adoptMe(await one<Me | ServerSession>('/api/v1/auth/me'));
  },
  requestManagerOverride: async (body) => {
    const json: Record<string, unknown> = {
      action: body.action,
      ...(body.registerSessionId ? { registerSessionId: body.registerSessionId } : {}),
      ...(body.managerUserId && body.pin ? { managerUserId: body.managerUserId, pin: body.pin } : {}),
    };
    if (body.email && body.password) {
      json.email = body.email;
      json.passwordKey = await derivePasswordKey(body.email, body.password);
    }
    return one<{ overrideToken: string; managerId: string; expiresAt: number }>('/api/v1/auth/manager-override', { method: 'POST', json });
  },
  inviteMember: async (body) => {
    const invite = await one<{ id: string; email: string; role: TeamMember['role'] }>('/api/v1/team/invitations', { method: 'POST', json: { email: body.email, role: body.role } });
    return { ...normalizeMember(invite), status: 'invited' };
  },
  updateMember: async (id, body) => {
    await one('/api/v1/team/' + id, { method: 'PATCH', json: body });
    const row = (await many<TeamMember>('/api/v1/team')).find((r) => r.id === id);
    if (!row) throw new StorefrontApiError('NOT_FOUND', 'Member not found after updating.', 404);
    return normalizeMember(row);
  },
  listAuditLog: async (cursor) => {
    const res = await call<Page<AuditLogEntry>>('/api/v1/audit-log' + qs({ limit: 40, cursor }));
    return { data: res.data.map(normalizeAudit), page: res.page };
  },
  listCategories: () => many<Category>('/api/v1/categories'),
  createCategory: (name) => one<Category>('/api/v1/categories', { method: 'POST', json: { name } }),
  posBootstrap: async (storeId,page) => {
    const raw = await one<{ categories: Category[]; products: Product[]; stock: ServerBalance[];nextCursor?:string|null }>('/api/v1/pos/bootstrap' + qs({ storeId,...(page?{paged:1,cursor:page.cursor,search:page.search,categoryId:page.categoryId,limit:page.limit}: {}) }));
    return {
      categories: raw.categories,
      products: raw.products.map((p) => normalizeProduct(p)),
      stock: raw.stock.map(normalizeInventory),
      nextCursor:raw.nextCursor,
    };
  },
  listAllProducts: async (params) => {
    const [products, variants] = await Promise.all([
      allPages<ServerProduct | Product>('/api/v1/products', { search: params?.search, categoryId: params?.categoryId }),
      allPages<ServerVariant>('/api/v1/variants', {}),
    ]);
    const byProduct = new Map<string, Variant[]>();
    for (const raw of variants) { const v = normalizeVariant(raw); byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]); }
    return products.map((p) => normalizeProduct(p, byProduct.get(p.id) ?? []));
  },
  getProduct: async (id) => normalizeProduct(await one<Product>('/api/v1/products/' + id)),
  createProduct: async (body) => {
    const [first, ...rest] = body.variants;
    if (!first) throw new StorefrontApiError('INVALID_PRODUCT', 'Add at least one variant.', 422);
    const created = await one<{ id: string; variantId: string }>('/api/v1/products', {
      method: 'POST', json: {
        name: body.name, categoryId: body.categoryId ?? null, brand: body.brand ?? null, description: body.description ?? null,
        ...(body.shopVisible === undefined ? {} : { shopVisible: body.shopVisible }),
        ...(body.shopFeatured === undefined ? {} : { shopFeatured: body.shopFeatured }),
        ...(body.shopDescription ? { shopDescription: body.shopDescription } : {}),
        ...(body.shopSort == null ? {} : { shopSort: body.shopSort }),
        sku: first.sku, barcode: first.barcode ?? undefined, variantName: first.name, unit: first.unit ?? 'pcs', taxCode: first.taxCode ?? null,
        priceMinor: first.priceMinor, costMinor: first.costMinor ?? 0, currency: first.currency,
        taxRateBps: first.taxRateBps ?? 0, taxMode: first.taxMode ?? 'exclusive', taxable: true,
      },
    });
    if (first.trackStock === false) await one('/api/v1/variants/' + created.variantId, { method: 'PATCH', json: { trackStock: false } });
    for (const variant of rest) await one('/api/v1/variants', {
      method: 'POST', json: {
        productId: created.id, name: variant.name, sku: variant.sku,
        barcode: variant.barcode ?? undefined, unit: variant.unit ?? 'pcs', taxCode: variant.taxCode ?? null,
        priceMinor: variant.priceMinor, costMinor: variant.costMinor ?? 0, taxRateBps: variant.taxRateBps ?? 0, taxMode: variant.taxMode ?? 'exclusive', trackStock: variant.trackStock,
      },
    });
    return normalizeProduct(await one<Product>('/api/v1/products/' + created.id));
  },
  updateProduct: async (id, body) => {
    await one('/api/v1/products/' + id, {
      method: 'PATCH', json: {
        name: body.name, categoryId: body.categoryId, brand: body.brand, description: body.description,
        status: body.active === undefined ? undefined : (body.active ? 'active' : 'archived'),
        shopVisible: body.shopVisible, shopFeatured: body.shopFeatured, shopDescription: body.shopDescription, shopSort: body.shopSort,
      },
    });
    return normalizeProduct(await one<Product>('/api/v1/products/' + id));
  },
  createVariant: async (body) => {
    const result = await one<{ id: string }>('/api/v1/variants', {
      method: 'POST', json: {
        productId: body.productId, name: body.name, sku: body.sku, barcode: body.barcode,
        unit: body.unit ?? 'pcs', taxCode: body.taxCode ?? null,
        priceMinor: body.priceMinor, costMinor: body.costMinor ?? 0, taxRateBps: body.taxRateBps ?? 0, taxMode: body.taxMode ?? 'exclusive', trackStock: body.trackStock,
      },
    });
    const all = await allPages<ServerVariant>('/api/v1/variants', { productId: body.productId });
    const match = all.find((v) => v.id === result.id);
    if (!match) throw new StorefrontApiError('RELOAD_REQUIRED', 'Variant created. Refresh the catalog to see it.', 409);
    return normalizeVariant(match);
  },
  addVariantBarcodeAlias: (id,barcode,format) => one<{barcode:string}>('/api/v1/variants/'+encodeURIComponent(id)+'/barcode-aliases',{method:'POST',json:{barcode,format}}),
  removeVariantBarcodeAlias: (id,barcode) => one<{barcode:string}>('/api/v1/variants/'+encodeURIComponent(id)+'/barcode-aliases/remove',{method:'POST',json:{barcode}}),
  generateVariantBarcodes: async (variantIds) => {
    try {
      return (await one<{ results: BulkBarcodeResult[] }>('/api/v1/variants/barcode/generate-bulk', { method: 'POST', json: { variantIds } })).results;
    } catch (e) {
      // A server without the bulk endpoint answers 404/405/501: say so plainly instead of showing a generic failure.
      if (e instanceof StorefrontApiError && [404, 405, 501].includes(e.status)) return unsupported('Bulk barcode generation');
      throw e;
    }
  },
  generateVariantBarcode: (id) => one<{ barcode: string }>('/api/v1/variants/' + encodeURIComponent(id) + '/barcode/generate', { method: 'POST' }),
  updateVariant: async (id, body) => {
    await one('/api/v1/variants/' + id, { method: 'PATCH', json: body });
    const all = await allPages<ServerVariant>('/api/v1/variants', {});
    const match = all.find((v) => v.id === id);
    if (!match) throw new StorefrontApiError('RELOAD_REQUIRED', 'Variant updated. Refresh the catalog to see it.', 409);
    return normalizeVariant(match);
  },
  findVariantByCode: async (code,storeId) => {
    const serial=await one<ServerVariant|null>('/api/v1/inventory/serials/lookup'+qs({code,storeId}));
    if(serial)return normalizeVariant(serial);
    // Exact catalog code first; scale-label parsing only when no exact code exists (a store code can look like a scale label).
    const found = await many<ServerVariant>('/api/v1/variants' + qs({ barcode: code }));
    if (found.length > 1) return null;
    if (found.length === 1) return normalizeVariant(found[0]!);
    const weighted=await one<ServerVariant|null>('/api/v1/inventory/scale-lookup'+qs({code}));
    return weighted ? normalizeVariant(weighted) : null;
  },
  previewImport: async (input: string | ImportRequest): Promise<ImportPreview> => {
    const [org, stores] = await Promise.all([
      one<Organization>('/api/v1/organization'),
      many<Store>('/api/v1/stores'),
    ]);
    const parsed = parseImportRequest(input, {
      currency: org.currency,
      defaultTaxRateBps: org.defaultTaxRateBps,
      taxInclusive: org.taxInclusive,
    });
    const existingSkuMode: ExistingSkuMode = typeof input === 'string' ? 'ignore' : (input.existingSkuMode ?? 'ignore');
    const stockMode: ImportStockMode = typeof input === 'string' ? 'preserve' : (input.stockMode ?? 'preserve');
    const explicitStoreId = typeof input === 'object' ? input.storeId : undefined;
    const hasStock = parsed.products.some((p) => p.variants.some((v) => (v.initialStock ?? 0) > 0));
    const storeId = explicitStoreId ?? (stores.length === 1 ? stores[0]!.id : undefined);
    const needsStore = (hasStock||stockMode!=='preserve') && !storeId;
    const chunks = chunkCatalogProducts(parsed.products, 50, 150);

    const skippedBySku = new Map<string, string>();
    const errorsBySku = new Map<string, string>();
    const stockChanges: Array<{sku:string;before:number;after:number;delta:number;mode:string}> = [];
    for (const chunk of chunks) {
      const result = await one<{
        valid: boolean; count: number;
        skipped?: Array<{ index: number; sku: string; reason: string }>;
        errors: Array<{ index: number; code: string; message: string }>;
        stockChanges?: Array<{index:number;sku:string;before:number;after:number;delta:number;mode:string}>;
      }>('/api/v1/catalog/imports', {
        method: 'POST',
        json: { dryRun: true, storeId, existingSkuMode, stockMode, products: chunk },
      });
      const flat = chunk.flatMap((p) => p.variants);
      for(const change of result.stockChanges??[])stockChanges.push(change);
      for (const s of result.skipped ?? []) {
        const key = (s.sku || flat[s.index]?.sku || '').toLowerCase();
        if (key) skippedBySku.set(key, s.reason);
      }
      for (const err of result.errors ?? []) {
        const key = (flat[err.index]?.sku ?? flat[0]?.sku ?? '').toLowerCase();
        if (key) errorsBySku.set(key, err.message);
      }
    }

    const importId = crypto.randomUUID();
    const preview = {...mergeImportPreview(importId, parsed, { skippedBySku, errorsBySku, needsStore, existingSkuMode }),stockMode,stockChanges};
    if (preview.errorCount === 0 && !needsStore && chunks.length > 0 && preview.validCount > 0) {
      importCache.set(importId, {
        chunks: chunks.map((products) => ({ products, idempotencyKey: crypto.randomUUID() })),
        storeId,
        existingSkuMode,
        stockMode,
      });
    }
    return preview;
  },
  listImportJobs:()=>many('/api/v1/catalog/import-jobs'),
  commitImport: async (importId, opts): Promise<ImportCommitResult> => {
    const saved = importCache.get(importId);
    if (!saved) throw new StorefrontApiError('IMPORT_EXPIRED',
      'Reupload the same file and settings to safely resume your prior import.', 409);
    const batchHashes=await Promise.all(saved.chunks.map(c=>hashImportedProducts(c.products)));
    type ImportJob = {id:string;appliedBatches:number;totalBatches:number;completedBatches:number[];deliveryReference?:string};
    const canonicalJob=await one<ImportJob>(
      '/api/v1/catalog/import-jobs',{
       method:'POST',json:{storeId:saved.storeId,existingSkuMode:saved.existingSkuMode,
         stockMode:saved.stockMode,batchHashes}
      });
    // The ordinary path always resumes the same receipt; ONLY an explicit
    // reviewed supplier document may start another physical stock delivery.
    if(opts?.newDeliveryReference && (saved.stockMode!=='add'||saved.existingSkuMode!=='update'))
      throw new StorefrontApiError('DELIVERY_MODE_REQUIRED','New deliveries require Update matching SKUs and Add stock.',422);
    const job=opts?.newDeliveryReference
      ?await one<ImportJob>('/api/v1/catalog/import-jobs/'+encodeURIComponent(canonicalJob.id)+'/new-delivery',{
        method:'POST',json:{deliveryReference:opts.newDeliveryReference,confirmPhysicalReceipt:true}
       })
      :canonicalJob;
    const alreadyApplied=new Set(job.completedBatches);
    const recovered=alreadyApplied.size;
    const categoriesSet=new Set<string>();
    let created=0,updated=0,skipped=0;
    const total=saved.chunks.length;
    // The receipt read is tenant-scoped. It recovers counts from earlier
    // committed batches without charging the customer or changing stock.
    if(recovered>0){
      const prior=await one<{receipts:Array<{batchIndex:number;response:{
        data:{created?:Array<{productId:string}>;updated?:unknown[];skipped?:unknown[];categoriesCreated?:string[]}
      }}>}>('/api/v1/catalog/import-jobs/'+encodeURIComponent(job.id));
      for(const receipt of prior.receipts){
        const res=receipt.response.data;
        created+=new Set((res.created??[]).map(c=>c.productId)).size;
        updated+=res.updated?.length??0;
        skipped+=res.skipped?.length??0;
        for(const name of res.categoriesCreated??[])categoriesSet.add(name);
      }
    }
    for (let i = 0; i < saved.chunks.length; i += 1) {
      if(alreadyApplied.has(i)){
        opts?.onProgress?.(i+1,total);
        continue;
      }
      const chunk = saved.chunks[i]!;
      const result = await one<{
        valid: boolean;
        created?: Array<{ productId: string }>;
        updated?: Array<{ productId: string; variantId: string; sku: string; stockDelta: number }>;
        skipped?: Array<{ index: number; sku: string; reason: string }>;
        categoriesCreated?: string[];
      }>('/api/v1/catalog/imports', {
        method: 'POST',idempotencyKey: chunk.idempotencyKey,
        json: {
          dryRun: false,storeId: saved.storeId,existingSkuMode:saved.existingSkuMode,
          stockMode:saved.stockMode,jobId:job.id,batchIndex:i,
          idempotencyKey:chunk.idempotencyKey,products:chunk.products
        },
      });
      if (!result.valid) throw new StorefrontApiError('IMPORT_CONFLICT',
        'Catalog changed since preview. Completed batches are safe; reupload to resume after review.',409);
      created += new Set((result.created ?? []).map((c) => c.productId)).size;
      updated += result.updated?.length ?? 0;
      skipped += result.skipped?.length ?? 0;
      for (const cat of result.categoriesCreated ?? []) categoriesSet.add(cat);
      opts?.onProgress?.(i + 1, total);
    }
    importCache.delete(importId);
    return { created, updated, skipped, categoriesCreated:[...categoriesSet],jobId:job.id,recoveredBatches:recovered,deliveryReference:job.deliveryReference };
  },
  listInventory: async (storeId) => (await allPages<ServerBalance>('/api/v1/inventory', { storeId })).map(normalizeInventory),
  updateStockThreshold: async (body) => { await one('/api/v1/inventory/threshold', { method: 'PATCH', json: body }); },
  listMovements: async (storeId, variantId) => (await allPages<InventoryMovement>(
    '/api/v1/inventory/movements', { storeId, variantId })).map(normalizeMovement),
  listInventoryCounts: async (storeId) => (await many<InventoryCount>('/api/v1/inventory/counts?storeId=' + encodeURIComponent(storeId))).map((r) => ({
    ...r, createdAt: iso(Number(r.createdAt)), updatedAt: iso(Number(r.updatedAt)),
    submittedAt: r.submittedAt ? iso(Number(r.submittedAt)) : null, approvedAt: r.approvedAt ? iso(Number(r.approvedAt)) : null,
  })),
  getInventoryCount: async (id) => {
    const r = await one<InventoryCount>('/api/v1/inventory/counts/' + id);
    return {...r,createdAt:iso(Number(r.createdAt)),updatedAt:iso(Number(r.updatedAt)),
      submittedAt:r.submittedAt?iso(Number(r.submittedAt)):null,approvedAt:r.approvedAt?iso(Number(r.approvedAt)):null,
      lines:r.lines?.map((l)=>({...l,updatedAt:iso(Number(l.updatedAt))}))};
  },
  createInventoryCount: async (body) => liveApi.getInventoryCount((await one<{id:string}>('/api/v1/inventory/counts',{method:'POST',json:body})).id),
  setInventoryCountLine: async (countId,variantId,countedQuantity) => { await one('/api/v1/inventory/counts/'+countId+'/lines/'+variantId,{method:'PATCH',json:{countedQuantity}}); },
  submitInventoryCount: async (id) => one('/api/v1/inventory/counts/'+id+'/submit',{method:'POST'}),
  approveInventoryCount: async (id) => one('/api/v1/inventory/counts/'+id+'/approve',{method:'POST'}),
  rejectInventoryCount: async (id,note) => one('/api/v1/inventory/counts/'+id+'/reject',{method:'POST',json:{note}}),
  listReorderSuggestions: async (storeId) => (await many<ReorderSuggestion>('/api/v1/inventory/reorder-suggestions?storeId='+encodeURIComponent(storeId))).map(r=>({...r,enabled:Boolean(r.enabled),snoozedUntil:r.snoozedUntil?iso(Number(r.snoozedUntil)):null})),
  updateReorderPolicy: async (variantId,body) => { await one('/api/v1/inventory/reorder-policies/'+variantId,{method:'PUT',json:body}); },
  snoozeLowStockAlert: async (variantId,storeId,hours) => { await one('/api/v1/inventory/alerts/'+variantId+'/snooze',{method:'POST',json:{storeId,hours}}); },
  previewCatalogBulkUpdate: async (body:CatalogBulkEdit) => one<{rows:CatalogBulkPreviewRow[];changedCount:number}>('/api/v1/catalog/bulk-updates/preview',{method:'POST',json:body}),
  commitCatalogBulkUpdate: async (body,expectedVersions,idempotencyKey) => one('/api/v1/catalog/bulk-updates',{method:'POST',idempotencyKey,json:{...body,expectedVersions,idempotencyKey}}),
  listSerialItems: async (storeId,variantId,status) => (await many<SerialItem>('/api/v1/inventory/serials'+qs({storeId,variantId,status}))).map(r=>({...r,receivedAt:iso(Number(r.receivedAt)),soldAt:r.soldAt?iso(Number(r.soldAt)):null,warrantyExpiresAt:r.warrantyExpiresAt?iso(Number(r.warrantyExpiresAt)):null})),
  registerSerialItems: async (body) => {await one('/api/v1/inventory/serials',{method:'POST',json:body});},
  updateSerialItem: async (id,body) => {await one('/api/v1/inventory/serials/'+id,{method:'PATCH',json:body});},
  updateVariantTrackingMode: async (id,mode) => {await one('/api/v1/catalog/variants/'+id+'/tracking-mode',{method:'PUT',json:{mode}});},
  listInventoryBatches: async (storeId,variantId) => (await many<InventoryBatch>('/api/v1/inventory/batches'+qs({storeId,variantId}))).map(r=>({...r,receivedAt:iso(Number(r.receivedAt)),expiryAt:r.expiryAt?iso(Number(r.expiryAt)):null})),
  registerInventoryBatch: async body => {await one('/api/v1/inventory/batches',{method:'POST',json:body});},
  updateInventoryBatch: async (id,body) => {await one('/api/v1/inventory/batches/'+id,{method:'PATCH',json:body});},
  updateVariantBatchTracking: async (id,enabled) => {await one('/api/v1/catalog/variants/'+id+'/batch-tracking',{method:'PUT',json:{enabled}});},
  updateVariantMeasurement: async (id,body) => {await one('/api/v1/catalog/variants/'+id+'/measurement',{method:'PUT',json:body});},
  listBundles: async () => many<BundleDefinition>('/api/v1/catalog/bundles'),
  updateBundle: async (id,components) => one<BundleDefinition>('/api/v1/catalog/variants/'+id+'/bundle',{method:'PUT',json:{components}}),
  disableBundle: async id => {await one('/api/v1/catalog/variants/'+id+'/bundle',{method:'DELETE'});},
  adjustInventory: async (body, idempotencyKey) => {
    const result = await one<{ balance?: { quantity: number; avgCostMinor?: number; totalCostMinor?: number } }>('/api/v1/inventory/adjustments',
      { method: 'POST', json: body, idempotencyKey });
    if (!result.balance) throw new StorefrontApiError('RELOAD_REQUIRED', 'Stock was adjusted. Refresh to confirm the new balance.', 409);
    return {
      variantId: body.variantId,
      storeId: body.storeId,
      onHand: result.balance.quantity,
      ...(result.balance.avgCostMinor !== undefined ? { avgCostMinor: result.balance.avgCostMinor } : {}),
      ...(result.balance.totalCostMinor !== undefined ? { totalCostMinor: result.balance.totalCostMinor } : {}),
    };
  },
  revalueInventory: async (body) => {
    const result = await one<{ balance?: { quantity: number; avgCostMinor?: number; totalCostMinor?: number } }>('/api/v1/inventory/revalue',
      { method: 'POST', json: body });
    if (!result.balance) throw new StorefrontApiError('RELOAD_REQUIRED', 'Inventory revalued. Refresh to confirm.', 409);
    return {
      variantId: body.variantId,
      storeId: body.storeId,
      onHand: result.balance.quantity,
      avgCostMinor: result.balance.avgCostMinor,
      totalCostMinor: result.balance.totalCostMinor,
    };
  },
  createTransfer: async (body, key) => {
    const created = await one<{ id: string }>('/api/v1/inventory/transfers', {
      method: 'POST', json: {
        fromStoreId: body.fromStoreId, toStoreId: body.toStoreId,
        lines: body.lines, idempotencyKey: key,
      }, idempotencyKey: key,
    });
    const rows = await many<ArrayTransfer>('/api/v1/inventory/transfers');
    const record = rows.find((t) => t.id === created.id);
    if (!record) throw new StorefrontApiError('RELOAD_REQUIRED', 'Transfer created. Refresh transfers to view it.', 409);
    return asTransfer(record);
  },
  receiveTransfer: async (id) => {
    await one('/api/v1/inventory/transfers/' + id + '/receive', { method: 'POST' });
    const rows = await many<ArrayTransfer>('/api/v1/inventory/transfers');
    const record = rows.find((t) => t.id === id);
    if (!record) throw new StorefrontApiError('RELOAD_REQUIRED', 'Transfer received. Refresh transfers to view it.', 409);
    return asTransfer(record);
  },
  listTransfers: async () => (await many<ArrayTransfer & { receivedAt?: number | null }>('/api/v1/inventory/transfers')).map(asTransfer),
  uploadLogo: async (file) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new StorefrontApiError('INVALID_MEDIA_TYPE', 'Use a PNG, JPEG or WebP image.', 422);
    if (file.size > 2 * 1024 * 1024) throw new StorefrontApiError('FILE_TOO_LARGE', 'Maximum image size is 2 MB.', 422);
    let response: Response;
    try { response = await fetch('/api/v1/media', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': file.type, ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: file }); }
    catch { throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Unable to reach Storefront. Your connection may be offline.', 0); }
    const payload = await response.json().catch(() => null) as { data?: { id: string }; error?: { code?: string; message?: string; details?: unknown } } | null;
    if (!response.ok || !payload?.data?.id) {
      if (response.status === 401) onUnauthorized?.();
      throw new StorefrontApiError(payload?.error?.code ?? 'HTTP_' + response.status, payload?.error?.message ?? 'Upload failed (' + response.status + ')', response.status, payload?.error?.details);
    }
    return { id: payload.data.id, url: mediaUrl(payload.data.id)! };
  },
  uploadProductImage: async (productId, file) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new StorefrontApiError('INVALID_MEDIA_TYPE', 'Use a PNG, JPEG or WebP image.', 422);
    if (file.size > 2 * 1024 * 1024) throw new StorefrontApiError('FILE_TOO_LARGE', 'Maximum image size is 2 MB.', 422);
    let response: Response;
    try { response = await fetch('/api/v1/media', { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': file.type, ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: file }); }
    catch { throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'Unable to reach Storefront. Your connection may be offline.', 0); }
    const payload = await response.json().catch(() => null) as { data?: { id: string }; error?: { code?: string; message?: string; details?: unknown } } | null;
    if (!response.ok || !payload?.data?.id) {
      if (response.status === 401) onUnauthorized?.();
      throw new StorefrontApiError(payload?.error?.code ?? 'HTTP_' + response.status, payload?.error?.message ?? 'Upload failed (' + response.status + ')', response.status, payload?.error?.details);
    }
    await one('/api/v1/products/' + productId, { method: 'PATCH', json: { imageAssetId: payload.data.id } });
    return normalizeProduct(await one<Product>('/api/v1/products/' + productId));
  },
  removeProductImage: async (productId) => {
    await one('/api/v1/products/' + productId, { method: 'PATCH', json: { imageAssetId: null } });
    return normalizeProduct(await one<Product>('/api/v1/products/' + productId));
  },
  listSuppliers: async () => (await many<Supplier & { createdAt?: number | string }>('/api/v1/suppliers')).map((x) => ({ ...x, createdAt: x.createdAt === undefined ? undefined : iso(x.createdAt) })),
  createSupplier: (body) => one<Supplier>('/api/v1/suppliers', { method: 'POST', json: body }),
  updateSupplier: (id, body) => one<Supplier>('/api/v1/suppliers/' + id, { method: 'PATCH', json: body }),
  listPurchaseOrders: async () => (await many<PurchaseOrderSummary & { createdAt: number | string }>('/api/v1/purchase-orders')).map((x) => ({ ...x, createdAt: iso(x.createdAt) })),
  getPurchaseOrder: async (id) => { const d = await one<PurchaseOrderDetail & { createdAt: number | string }>('/api/v1/purchase-orders/' + id); return { ...d, createdAt: iso(d.createdAt) }; },
  createPurchaseOrder: async (body) => { const d = await one<PurchaseOrderDetail>('/api/v1/purchase-orders', { method: 'POST', json: body }); return { ...d, createdAt: new Date().toISOString(), items: d.items.map((i) => ({ ...i, receivedQuantity: 0 })) }; },
  receivePurchaseOrder: async (id, body, idempotencyKey) => { await call('/api/v1/purchase-orders/' + id + '/receive', { method: 'POST', json: { idempotencyKey, items: body.items }, idempotencyKey }); },
  listRegisterSessions: async (params) => {
    const res = await call<Page<RegisterSession & { openedAt: number; closedAt?: number | null }>>('/api/v1/register-sessions' + qs(params ?? {}));
    return { data: res.data.map(normalizeSession), page: res.page };
  },
  getSessionSummary: async (id) => {
    const summary = await one<{
      session: RegisterSession & { openedAt: number; closedAt?: number | null; closingCashMinor?: number | null; expectedCashAtCloseMinor?: number | null; cashVarianceAtCloseMinor?: number | null };
      expectedCashMinor: number; cashDifferenceMinor: number | null;
      payments: Array<{ method: import('./types').TenderMethod; transactions: number; amountMinor: number }>;
      cashSalesMinor: number; cashInMinor: number; cashOutMinor: number; cashRefundMinor: number; cashMovementCount: number; closeAuditCount: number; cashSnapshotDriftMinor: number;
    }>('/api/v1/register-sessions/' + id + '/summary', { signal: AbortSignal.timeout(15000) });
    return {
      ...normalizeSession(summary.session),
      expectedCashMinor: summary.expectedCashMinor,
      varianceMinor: summary.cashDifferenceMinor ?? undefined,
      summary: {
        orderCount: summary.payments.reduce((n, t) => n + t.transactions, 0),
        totalMinor: summary.payments.reduce((n, t) => n + t.amountMinor, 0),
        byTender: summary.payments.map((t) => ({ method: t.method, amountMinor: t.amountMinor })),
        cashSalesMinor: summary.cashSalesMinor, cashInMinor: summary.cashInMinor,
        cashOutMinor: summary.cashOutMinor, cashRefundMinor: summary.cashRefundMinor,
        cashMovementCount: summary.cashMovementCount, closeAuditCount: summary.closeAuditCount,
        cashSnapshotDriftMinor: summary.cashSnapshotDriftMinor,
      },
    };
  },
  openCashDrawer: async (sessionId, body) => {
    await one('/api/v1/register-sessions/' + sessionId + '/drawer-open', { method: 'POST', json: body });
  },
  listCashMovements: (sessionId, cursor) => call<Page<CashMovement>>(
    '/api/v1/register-sessions/' + sessionId + '/cash-movements' + qs({ limit: 30, cursor })),
  addCashMovement: (sessionId, body) => one<CashMovement>(
    '/api/v1/register-sessions/' + sessionId + '/cash-movements',
    { method: 'POST', json: body, idempotencyKey: body.idempotencyKey, signal: AbortSignal.timeout(25000) }),
  openSession: async (body) => {
    const opened = await one<RegisterSession>('/api/v1/register-sessions/open', { method: 'POST', json: body });
    const registers = await many<Register>('/api/v1/registers');
    return normalizeSession({ ...opened, storeId: registers.find((r) => r.id === body.registerId)?.storeId ?? '', openedAt: opened.openedAt });
  },
  activeSession: async (registerId) => {
    try {
      const found = await one<RegisterSession | null>('/api/v1/register-sessions/active' + qs({ registerId }));
      if (!found) return null;
      const registers = await many<Register>('/api/v1/registers');
      return normalizeSession({ ...found, storeId: registers.find((r) => r.id === registerId)?.storeId ?? '' });
    } catch (e) {
      if (e instanceof StorefrontApiError && e.status === 404) return null;
      throw e;
    }
  },
  closeSession: async (id, body) => {
    const closed = await one<{ id: string; closedAt: number; closingCashMinor: number }>(
      '/api/v1/register-sessions/' + id + '/close',
      {
        method: 'POST', json: {
          closingCashMinor: body.countedCashMinor, notes: body.notes,
          ...(body.idempotencyKey ? { idempotencyKey: body.idempotencyKey } : {}),
        },
        idempotencyKey: body.idempotencyKey, signal: AbortSignal.timeout(25000),
      });
    const summary = await one<{
      session: { openingCashMinor: number }; expectedCashMinor: number; cashDifferenceMinor: number | null;
      payments: Array<{ method: import('./types').TenderMethod; transactions: number; amountMinor: number }>;
      cashSalesMinor: number; cashInMinor: number; cashOutMinor: number; cashRefundMinor: number; cashMovementCount: number; closeAuditCount: number; cashSnapshotDriftMinor: number;
    }>('/api/v1/register-sessions/' + id + '/summary', { signal: AbortSignal.timeout(15000) });
    return {
      id, registerId: '', storeId: '', openedAt: '',
      openingCashMinor: summary.session.openingCashMinor, closedAt: iso(closed.closedAt),
      countedCashMinor: closed.closingCashMinor, expectedCashMinor: summary.expectedCashMinor,
      varianceMinor: summary.cashDifferenceMinor ?? 0,
      summary: {
        orderCount: summary.payments.reduce((n, t) => n + t.transactions, 0),
        totalMinor: summary.payments.reduce((n, t) => n + t.amountMinor, 0),
        byTender: summary.payments.map((t) => ({ method: t.method, amountMinor: t.amountMinor })),
        cashSalesMinor: summary.cashSalesMinor, cashInMinor: summary.cashInMinor,
        cashOutMinor: summary.cashOutMinor, cashRefundMinor: summary.cashRefundMinor,
        cashMovementCount: summary.cashMovementCount, closeAuditCount: summary.closeAuditCount,
        cashSnapshotDriftMinor: summary.cashSnapshotDriftMinor,
      },
    };
  },
  checkout: async (body: CheckoutBody) => {
    const payload = body.tenders?.length
      ? { registerSessionId: body.registerSessionId, idempotencyKey: body.idempotencyKey, customerId: body.customerId, overrideToken: body.overrideToken, lines: body.lines, tenders: body.tenders, expectedPayableMinor: body.expectedPayableMinor, quoteToken:body.quoteToken, loyaltyRedeemPoints:body.loyaltyRedeemPoints, provisional:body.provisional }
      : { registerSessionId: body.registerSessionId, idempotencyKey: body.idempotencyKey, customerId: body.customerId, overrideToken: body.overrideToken, lines: body.lines, tender: body.tender, expectedPayableMinor: body.expectedPayableMinor, quoteToken:body.quoteToken, loyaltyRedeemPoints:body.loyaltyRedeemPoints, provisional:body.provisional };
    checkoutRequestSchema.parse(payload);
    const result = await one<ServerReceipt>('/api/v1/checkout', {
      method: 'POST', json: payload, idempotencyKey: body.idempotencyKey,
      signal: AbortSignal.timeout(25000),
    });
    if (!result?.id || result.status !== 'completed') throw new StorefrontApiError(
      'UNCONFIRMED_CHECKOUT', 'Checkout was not confirmed by the commerce server.', 503);
    try {
      const detailed = await one<Receipt>('/api/v1/orders/' + result.id + '/receipt',
        { signal: AbortSignal.timeout(15000) });
      const receipt = normalizeReceipt(detailed);
      const cash = receipt.order.payments.find((p) => p.method === 'cash');
      if (cash && !cash.changeMinor && result.changeMinor) cash.changeMinor = result.changeMinor;
      return receipt;
    } catch {
      throw new StorefrontApiError('CHECKOUT_RECEIPT_UNAVAILABLE',
        'The server recorded this checkout but its receipt could not be loaded. Do not charge again; retry the saved payment reference to recover the receipt.', 503);
    }
  },
  listOrders: async (p) => {
    const range = reportQuery(p);
    return (await allPages<Order>('/api/v1/orders', orderParams(p, range))).map(normalizeOrder);
  },
  listOrdersPage: async (p) => {
    const range = reportQuery(p);
    const res = await call<Page<Order>>('/api/v1/orders' + qs({ ...orderParams(p, range), cursor: p.cursor, limit: p.limit ?? 50 }));
    return { rows: res.data.map(normalizeOrder), cursor: res.page?.cursor ?? null };
  },
  getOrder: async (id) => normalizeOrder(await one<Order>('/api/v1/orders/' + id)),
  getReceipt: async (id) => normalizeReceipt(await one<Receipt>('/api/v1/orders/' + id + '/receipt')),
  returnOrder: async (id, body: ReturnBody) => {
    await one('/api/v1/orders/' + id + '/returns', {
      method: 'POST', idempotencyKey: body.idempotencyKey, json: {
        idempotencyKey: body.idempotencyKey, registerSessionId: body.registerSessionId,
        overrideToken: body.overrideToken,
        reason: body.reason, method: body.expectedPayouts?'original':body.refundTender, attestedByCashier: body.attestedByCashier,expectedRefundMinor:body.expectedRefundMinor,expectedPayouts:body.expectedPayouts,
        items: body.lines.map((line) => ({ orderItemId: line.orderLineId, quantity: line.quantity, restock: line.restock ?? body.restock,serialItemIds:line.serialItemIds,batchReturns:line.batchReturns })),
      },
    });
    try { return normalizeOrder(await one<Order>('/api/v1/orders/' + id)); }
    catch { throw new StorefrontApiError('RETURN_DETAIL_UNAVAILABLE','The server recorded the return but could not load the order. Retry the original return reference, not a new refund.',503); }
  },
  reportSummary: async (p) => {
    const [raw, org] = await Promise.all([
      one<ReportSummary>('/api/v1/reports/summary' + qs(reportQuery(p))),
      one<Organization>('/api/v1/organization'),
    ]);
    return normalizeSummary(raw, org.currency);
  },
  reportProducts: async (p) => (await many<ProductReportRow>(
    '/api/v1/reports/products' + qs(reportQuery(p)))).map(normalizeProductReport),
  reportCashiers: async (p) => many<CashierReportRow>('/api/v1/reports/cashiers' + qs(reportQuery(p))),
  reportValuation: (p) => one<ValuationSummary>('/api/v1/reports/valuation' + qs(p ?? {})),
  reportCategories: (p) => one<CategoryReportRow[]>('/api/v1/reports/categories' + qs(reportQuery(p))),
  reportCustomers: async (p) => {
    const raw = await one<CustomerReport>('/api/v1/reports/customers' + qs(reportQuery(p)));
    return { ...raw, rows: raw.rows.map((r) => ({ ...r, firstOrderAt: iso(r.firstOrderAt), lastOrderAt: iso(r.lastOrderAt) })) };
  },
  reportTaxes: (p) => one<TaxReport>('/api/v1/reports/taxes' + qs(reportQuery(p))),
  reportCashUp: async (p) => {
    const raw = await one<CashUpReport>('/api/v1/reports/registers' + qs(reportQuery(p)));
    return { ...raw, sessions: raw.sessions.map((r): CashUpRow => ({ ...r, openedAt: iso(r.openedAt), closedAt: r.closedAt ? iso(r.closedAt) : null })) };
  },
  reportStockHealth: (p) => one<StockHealth>('/api/v1/reports/stock-health' + qs({ storeId: p.storeId, days: p.days })),
  listSavedViews: (scope) => one<SavedView[]>('/api/v1/saved-views' + qs({ scope })),
  saveView: (body) => one<SavedView>('/api/v1/saved-views', { method: 'POST', json: body }),
  deleteSavedView: async (id) => { await call('/api/v1/saved-views/' + encodeURIComponent(id), { method: 'DELETE' }); },
  listReportSchedules: () => one<ReportSchedule[]>('/api/v1/report-schedules'),
  createReportSchedule: (body) => one<ReportSchedule>('/api/v1/report-schedules', { method: 'POST', json: body }),
  setReportScheduleEnabled: (id, enabled) => one<ReportSchedule>('/api/v1/report-schedules/' + encodeURIComponent(id), { method: 'PATCH', json: { enabled } }),
  deleteReportSchedule: async (id) => { await call('/api/v1/report-schedules/' + encodeURIComponent(id), { method: 'DELETE' }); },
  listCustomers: async (search) => (await allPages<Customer>(
    '/api/v1/customers', { search })).map(normalizeCustomer),
  getCustomer: async (id) => normalizeCustomer(await one<Customer>('/api/v1/customers/' + id)),
  createCustomer: async (body) => normalizeCustomer(await one<Customer>(
    '/api/v1/customers', { method: 'POST', json: body })),
  updateCustomer: async (id, body) => normalizeCustomer(await one<Customer>(
    '/api/v1/customers/' + id, { method: 'PATCH', json: body })),
  wooStatus: async () => {
    try { return normalizeWoo(await one<WooStatus>('/api/v1/integrations/woocommerce/status')); }
    catch (e) { if (e instanceof StorefrontApiError && e.status === 404) return { connected: false }; throw e; }
  },
  wooConnect: async (body) => normalizeWoo(await one<WooStatus>(
    '/api/v1/integrations/woocommerce/connect',
    { method: 'POST', json: { url: body.siteUrl, consumerKey: body.consumerKey, consumerSecret: body.consumerSecret } })),
  wooSync: async () => { await call('/api/v1/integrations/woocommerce/sync', { method: 'POST', json: { page: 1 } }); },
  wooEvents: async () => (await many<WooEvent>('/api/v1/integrations/woocommerce/events')).map(normalizeWooEvent),
};

/** Woo 2.0 owner/manager console. Uses the existing in-memory CSRF/session flow. */
export type Woo2ConnectReceipt = {
  id: string; status: string; syncState: string; siteUrl: string;
  webhookEndpoint: string; webhookSecret: string; webhookSetupRequired: boolean;
  fulfillmentStoreId: string | null;
};
export type Woo2Mapping = {
  id: string; remoteProductId: number; remoteVariationId: number; remoteName: string; sku: string | null;
  attributesJson: string; remotePriceMinor: number | null; remoteStockMode: string;
  state: 'pending' | 'approved' | 'conflict' | 'archived'; localProductId: string | null;
  localVariantId: string | null; fulfillmentStoreId: string | null; lastSeenAt: number;
};
export type Woo2Conflict = {
  id: string; mappingId: string | null; remoteOrderId: string | null; code: string;
  detailJson: string; state: string; createdAt: number;
};
export type Woo2Diagnostics = {
  syncState: string; connectionId: string;
  inbox: Array<{ state: string; count: number; nextAttemptAt: number | null }>;
  jobs: Array<{ state: string; count: number; nextAttemptAt: number | null }>;
  outbox: Array<{ state: string; count: number; nextAttemptAt: number | null }>;
};
export type Woo2DeadLetter = {
  id: string; sourceKind: string; sourceId: string; errorCode: string; attempts: number; createdAt: number;
};
export type Woo2Job = {
  id: string; kind: string; targetId: string | null; state: string; attempts: number;
  nextAttemptAt: number; leaseUntil: number | null; lastError: string | null;
  createdAt: number; updatedAt: number;
};
export type Woo2SyncRun = {
  id: string; kind: string; cursor: string | null; scanned: number; updated: number;
  conflicts: number; startedAt: number; completedAt: number | null; errorCode: string | null;
};
export type Woo2OnlineOrder = {
  id: string; externalOrderId: string; status: string; stockState: string; totalMinor: number;
  currency: string; createdAt: number;
};
export type Woo2OrderLine = {
  remoteLineId: string; productId: number; variationId: number; variantId: string | null;
  storeId: string | null; orderedQuantity: number; refundedQuantity: number;
  appliedQuantity: number; grossAppliedQuantity: number; restockApprovedQuantity: number;
};
const wooPath = '/api/v1/integrations/woocommerce';
export const woo2Api = {
  connectDetailed: (body: { siteUrl: string; consumerKey: string; consumerSecret: string }) =>
    one<Woo2ConnectReceipt>(wooPath + '/connect', {
      method: 'POST',
      json: { url: body.siteUrl, consumerKey: body.consumerKey, consumerSecret: body.consumerSecret },
    }),
  mappings: () => many<Woo2Mapping>(wooPath + '/mappings'),
  conflicts: () => many<Woo2Conflict>(wooPath + '/conflicts'),
  orders: () => many<Woo2OnlineOrder>(wooPath + '/orders'),
  lines: (remoteId: string) => many<Woo2OrderLine>(wooPath + '/orders/' + encodeURIComponent(remoteId)),
  diagnostics: () => one<Woo2Diagnostics>(wooPath + '/diagnostics'),
  deadLetters: () => many<Woo2DeadLetter>(wooPath + '/dead-letters'),
  jobs: () => many<Woo2Job>(wooPath + '/jobs'),
  syncRuns: () => many<Woo2SyncRun>(wooPath + '/sync-runs'),
  rotateSecret: () => one<{ webhookEndpoint: string; webhookSecret: string }>(wooPath + '/rotate-webhook-secret',
    { method: 'POST', json: {} }),
  remap: (mappingId: string, localVariantId: string, reason: string) => one(wooPath + '/mappings/' + mappingId + '/remap',
    { method: 'POST', json: { localVariantId, reason } }),
  approve: (mappingId: string, body: { localVariantId?: string; fulfillmentStoreId?: string }) =>
    one<{ id: string; state: string }>(wooPath + '/mappings/' + mappingId + '/approve', { method: 'POST', json: body }),
  resolve: (id: string, resolution: string) => one(wooPath + '/conflicts/' + id + '/resolve', { method: 'POST', json: { resolution } }),
  setStore: (fulfillmentStoreId: string | null) => one(wooPath + '/settings', { method: 'PATCH', json: { fulfillmentStoreId } }),
  pause: () => one<{ state: string }>(wooPath + '/pause', { method: 'POST', json: {} }),
  resume: () => one<{ state: string }>(wooPath + '/resume', { method: 'POST', json: {} }),
  reconcile: () => one(wooPath + '/reconciliation/run', { method: 'POST', json: {} }),
  syncOrders: () => one(wooPath + '/sync-orders', { method: 'POST', json: { page: 1 } }),
  pushStock: () => one(wooPath + '/push-stock', { method: 'POST', json: { limit: 50 } }),
  redrive: (id: string) => one(wooPath + '/dead-letters/' + id + '/redrive', { method: 'POST', json: {} }),
  retryJob: (id: string) => one(wooPath + '/jobs/' + id + '/retry', { method: 'POST', json: {} }),
  restock: (orderId: string, lineId: string, quantity: number) => one(
    wooPath + '/orders/' + encodeURIComponent(orderId) + '/lines/' + encodeURIComponent(lineId) + '/restock',
    { method: 'POST', json: { quantity } }),
};

/** Manager-reviewed offline cash recovery: audit only, never writes order or stock. */
export type OfflineRecoveryReview = {
  idempotencyKey: string; storeId: string; registerSessionId: string;
  resolution: 'cash_refunded' | 'cash_not_taken' | 'handled_in_another_order';
  note: string; orderId?: string;
};
export function fetchReturnQuote(orderId:string,items:{orderItemId:string;quantity:number;restock:boolean;serialItemIds?:string[];batchReturns?:{id:string;quantity:number}[]}[],signal?:AbortSignal){
 return one<import('./types').ReturnQuote>('/api/v1/orders/'+encodeURIComponent(orderId)+'/return-quote',{method:'POST',json:{items},signal});
}
export async function reviewReturn(orderId:string,body:{idempotencyKey:string;resolution:'payout_not_made'|'payout_reconciled_outside_storefront';note:string}){
 return one<{id:string;alreadyReviewed:boolean}>('/api/v1/orders/'+encodeURIComponent(orderId)+'/return-reviews',{method:'POST',idempotencyKey:body.idempotencyKey,json:body});
}

export const offlineRecoveryApi = {
  review: (body: OfflineRecoveryReview) =>
    one<{ id: string; resolution: string; alreadyReviewed: boolean }>(
      '/api/v1/offline-recovery/reviews', { method: 'POST', json: body }),
};

export type ExchangeRequest={
 refundToCredit?:true;
 idempotencyKey:string;items:{orderItemId:string;quantity:number;restock:boolean;serialItemIds?:string[];batchReturns?:{id:string;quantity:number}[]}[];reason:string;
 expectedRefundMinor:number;expectedPayouts:import('./types').ReturnQuote['payouts'];
 replacement:import('@storefront/contracts').CheckoutRequest;settlementConfirmed:true;externalSettlementAttested?:boolean;
};
export type ExchangeResult={id:string;originalOrderId:string;replacement:{id:string;orderNumber:string;totalMinor:number};refund:{id:string;amountMinor:number};cashNetMinor:number};
export type ExchangeLink={id:string;originalOrderId:string;replacementOrderId:string;originalOrderNumber:string;replacementOrderNumber:string;refundId:string;createdAt:number};
export const exchangeApi={
 commit:(orderId:string,body:ExchangeRequest)=>one<ExchangeResult>('/api/v1/orders/'+encodeURIComponent(orderId)+'/exchanges',{method:'POST',idempotencyKey:body.idempotencyKey,json:body}),
 links:(orderId:string)=>one<ExchangeLink[]>('/api/v1/orders/'+encodeURIComponent(orderId)+'/exchanges'),
 review:(orderId:string,body:{idempotencyKey:string;resolution:'settlement_not_made'|'settlement_reconciled_outside_storefront';note:string})=>one<{id:string;alreadyReviewed:boolean}>('/api/v1/orders/'+encodeURIComponent(orderId)+'/exchange-reviews',{method:'POST',idempotencyKey:body.idempotencyKey,json:body}),
};

export const walletApi = {
  read: (id: string, before?: number) =>
    one<CustomerWallet>('/api/v1/customers/' + encodeURIComponent(id) + '/wallet' + qs({ before })),
  adjust: (id: string, body: WalletAdjustment) =>
    one<WalletBalance>('/api/v1/customers/' + encodeURIComponent(id) + '/wallet/adjustments',
      { method:'POST', json:body, idempotencyKey:body.idempotencyKey }),
  rules: () => one<WalletRules>('/api/v1/loyalty'),
  update: (json: WalletRules) => one<WalletRules>('/api/v1/loyalty',{method:'PUT',json}),
  report: () => one<CreditLiability>('/api/v1/reports/credit-liability'),
};

/** Merchant side of the online shop. Same session and CSRF handling as every other live call; never used in demo mode. */
export const shopAdminApi = {
  getSettings: () => one<ShopSettings>('/api/v1/shop-settings'),
  saveSettings: (body: ShopSettingsInput) => one<ShopSettings>('/api/v1/shop-settings', { method: 'PUT', json: body }),
  listOrders: (p: { status?: ShopOrderStatusValue | null; cursor?: string | null; limit?: number } = {}) =>
    call<AdminShopOrderPage>('/api/v1/shop-orders' + qs({ status: p.status, cursor: p.cursor, limit: p.limit })),
  getOrder: (id: string) => one<AdminShopOrderDetail>('/api/v1/shop-orders/' + encodeURIComponent(id)),
  setStatus: (id: string, status: ShopOrderStatusValue) => one<AdminShopOrderDetail>('/api/v1/shop-orders/' + encodeURIComponent(id) + '/status', { method: 'POST', json: { status } }),
  cancel: (id: string, reason: string) => one<AdminShopOrderDetail>('/api/v1/shop-orders/' + encodeURIComponent(id) + '/cancel', { method: 'POST', json: { reason } }),
  /** The Idempotency-Key header must equal the body key; a repeat with the same key and body returns the same sale. */
  confirmPayment: (id: string, body: { idempotencyKey: string; method: ConfirmPaymentMethod; reference?: string }) =>
    one<AdminShopOrderDetail>('/api/v1/shop-orders/' + encodeURIComponent(id) + '/confirm-payment', { method: 'POST', json: body, idempotencyKey: body.idempotencyKey }),
};

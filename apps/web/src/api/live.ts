import { apiRequest, StorefrontApiError } from '../lib/api';
import type {
  Api, Category, CheckoutBody, Customer, ImportPreview, InventoryItem, InventoryMovement, Me, One, Order, Organization, Page, Product,
  ProductReportRow, Receipt, Register, RegisterSession, ReportSummary, ReturnBody, Store, TeamMember, Transfer, Variant, WooEvent, WooStatus,
} from './types';
import { checkoutRequestSchema, type AuthSession as ServerSession, type ProductSummary as ServerProduct, type Variant as ServerVariant, type StockBalance as ServerBalance } from '@storefront/contracts';
import { activeStore, activeRegister, normalizeMe, normalizeProduct, normalizeVariant, normalizeInventory, normalizeMovement, normalizeCustomer, normalizeOrder, normalizeReceipt, normalizeSummary, normalizeProductReport, normalizeSession, normalizeMember, normalizeWoo, normalizeWooEvent, iso } from './compat';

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

export const liveApi: Api = {
  mode: 'live',
  me: async () => adoptMe(await one<Me | ServerSession>('/api/v1/auth/me')),
  login: async (body) => { await call('/api/v1/auth/login', { method: 'POST', json: body }); return adoptMe(await one<Me | ServerSession>('/api/v1/auth/me')); },
  register: async (body) => {
    const result = await call<One<{verificationRequired?:boolean}>>('/api/v1/auth/register', {
      method:'POST',json:{email:body.email,password:body.password,
        organizationName:body.organizationName,storeName:body.organizationName,currency:'INR'},
    });
    if (result.data.verificationRequired)
      throw new StorefrontApiError('VERIFICATION_REQUIRED','Your account was created. Check your email to verify it before signing in.',202);
    return adoptMe(await one<Me | ServerSession>('/api/v1/auth/me'));
  },
  logout: async () => { try { await call('/api/v1/auth/logout', { method: 'POST' }); } finally { csrfToken = undefined; } },
  // No password-recovery endpoint exists in the v1 contract yet; this surfaces a truthful error instead of faking success.
  requestPasswordReset: async (email) => { await call('/api/v1/auth/forgot-password', { method: 'POST', json: { email } }); },
  getOrganization: async () => ({locale:'en-IN', ...(await one<Organization>('/api/v1/organization'))}),
  updateOrganization: async (body) => {
    if (body.defaultTaxRateBps !== undefined || body.taxInclusive !== undefined ||
        body.cashRoundingMinor !== undefined || body.receiptHeader !== undefined ||
        body.receiptFooter !== undefined) unsupported('Organization-wide tax and receipt configuration');
    const current=await one<Organization>('/api/v1/organization');
    if (body.currency && current.currency!==body.currency) unsupported('Changing an existing business currency');
    if (body.name && body.name!==current.name)
      await one('/api/v1/organization', {method:'PATCH',json:{name:body.name}});
    return { ...current, name:body.name??current.name, locale:current.locale??'en-IN' };
  },
  listStores: async () => (await many<Store>('/api/v1/stores')).map(activeStore),
  createStore: async (body) => {
    if (body.address?.trim()) unsupported('Saving store addresses');
    return activeStore(await one<Store>('/api/v1/stores', { method: 'POST', json:{name:body.name,timezone:body.timezone??'Asia/Kolkata'} }));
  },
  updateStore: async (id,body) => {
    if(body.address?.trim()) unsupported('Saving store addresses');
    const updated=await one<Store>('/api/v1/stores/'+id,{method:'PATCH',json:{name:body.name}});
    return activeStore(updated);
  },
  listRegisters: async () => (await many<Register>('/api/v1/registers')).map(activeRegister),
  createRegister: async (body) => activeRegister(await one<Register>('/api/v1/registers', { method: 'POST', json: body })),
  listTeam: async () => (await many<TeamMember>('/api/v1/team')).map(normalizeMember),
  inviteMember: async (body) => {
    const invite=await one<{id:string;email:string;role:TeamMember['role']}>('/api/v1/team/invitations',{method:'POST',json:{email:body.email,role:body.role}});
    return {...normalizeMember(invite),status:'invited'};
  },
  updateMember: async (id,body) => {
    if (body.status || body.storeIds) unsupported('Member status and store-scoped role updates');
    await one('/api/v1/team/'+id,{method:'PATCH',json:{role:body.role}});
    const row=(await many<TeamMember>('/api/v1/team')).find(r=>r.id===id);
    if(!row) throw new StorefrontApiError('NOT_FOUND','Member not found after updating.',404);
    return normalizeMember(row);
  },
  listCategories: () => many<Category>('/api/v1/categories'),
  createCategory: (name) => one<Category>('/api/v1/categories', { method: 'POST', json: { name } }),
  listAllProducts: async (params) => {
    const [products, variants] = await Promise.all([
      allPages<ServerProduct | Product>('/api/v1/products',{search:params?.search,categoryId:params?.categoryId}),
      many<ServerVariant>('/api/v1/variants'),
    ]);
    const byProduct = new Map<string,Variant[]>();
    for(const raw of variants){const v=normalizeVariant(raw);byProduct.set(v.productId,[...(byProduct.get(v.productId)??[]),v]);}
    return products.map(p=>normalizeProduct(p,byProduct.get(p.id)??[]));
  },
  getProduct: async (id) => normalizeProduct(await one<Product>('/api/v1/products/'+id)),
  createProduct: async (body) => {
    const [first,...rest]=body.variants;
    if(!first) throw new StorefrontApiError('INVALID_PRODUCT','Add at least one variant.',422);
    const created=await one<{id:string;variantId:string}>('/api/v1/products',{method:'POST',json:{
      name:body.name,categoryId:body.categoryId??null,sku:first.sku,
      barcode:first.barcode??undefined,variantName:first.name,
      priceMinor:first.priceMinor,currency:first.currency,
      taxRateBps:first.taxRateBps??0,taxable:true,
    }});
    if(first.trackStock===false)await one('/api/v1/variants/'+created.variantId,{method:'PATCH',json:{trackStock:false}});
    for (const variant of rest) await one('/api/v1/variants',{method:'POST',json:{
      productId:created.id,name:variant.name,sku:variant.sku,
      barcode:variant.barcode??undefined,priceMinor:variant.priceMinor,
      costMinor:0,taxRateBps:variant.taxRateBps??0,trackStock:variant.trackStock,
    }});
    return normalizeProduct(await one<Product>('/api/v1/products/'+created.id));
  },
  updateProduct: async (id,body) => {
    await one('/api/v1/products/'+id,{method:'PATCH',json:{
      name:body.name,categoryId:body.categoryId,status:body.active===undefined?undefined:(body.active?'active':'archived'),
    }});
    return normalizeProduct(await one<Product>('/api/v1/products/'+id));
  },
  createVariant: async (body) => {
    const result=await one<{id:string}>('/api/v1/variants',{method:'POST',json:{
      productId:body.productId,name:body.name,sku:body.sku,barcode:body.barcode,
      priceMinor:body.priceMinor,costMinor:0,taxRateBps:body.taxRateBps??0,trackStock:body.trackStock,
    }});
    const all=await many<ServerVariant>('/api/v1/variants?productId='+encodeURIComponent(body.productId));
    const match=all.find(v=>v.id===result.id);
    if(!match) throw new StorefrontApiError('RELOAD_REQUIRED','Variant created. Refresh the catalog to see it.',409);
    return normalizeVariant(match);
  },
  updateVariant: async (id,body) => {
    await one('/api/v1/variants/'+id,{method:'PATCH',json:body});
    const all=await many<ServerVariant>('/api/v1/variants');
    const match=all.find(v=>v.id===id);
    if(!match) throw new StorefrontApiError('RELOAD_REQUIRED','Variant updated. Refresh the catalog to see it.',409);
    return normalizeVariant(match);
  },
  findVariantByCode: async (code) => {
    const found = await many<ServerVariant>('/api/v1/variants'+qs({barcode:code}));
    const match=found.find(v=>v.barcode===code || v.sku===code);
    return match?normalizeVariant(match):null;
  },
  previewImport: (csv) => one<ImportPreview>('/api/v1/catalog/imports', { method: 'POST', json: { csv, dryRun: true } }),
  commitImport: (importId) => one<{ created: number }>('/api/v1/catalog/imports', { method: 'POST', json: { importId, commit: true } }),
  listInventory: (storeId) => allPages<InventoryItem>('/api/v1/inventory', { storeId }),
  listMovements: (storeId, variantId) => allPages<InventoryMovement>('/api/v1/inventory/movements', { storeId, variantId }),
  adjustInventory: (body, idempotencyKey) => one<InventoryItem>('/api/v1/inventory/adjustments', { method: 'POST', json: body, idempotencyKey }),
  createTransfer: (body, key) => one<Transfer>('/api/v1/inventory/transfers', { method: 'POST', json: body, idempotencyKey: key }),
  receiveTransfer: (id) => one<Transfer>(`/api/v1/inventory/transfers/${id}/receive`, { method: 'POST' }),
  openSession: (body) => one<RegisterSession>('/api/v1/register-sessions/open', { method: 'POST', json: body }),
  activeSession: async (registerId) => {
    try { return await one<RegisterSession | null>(`/api/v1/register-sessions/active${qs({ registerId })}`); }
    catch (e) { if (e instanceof StorefrontApiError && e.status === 404) return null; throw e; }
  },
  closeSession: (id, body) => one<RegisterSession>(`/api/v1/register-sessions/${id}/close`, { method: 'POST', json: body }),
  checkout: async (body: CheckoutBody) => {
    // Validate shape client-side with the shared contract; the SERVER remains the only authority on prices/totals.
    const { customerId, ...contractBody } = body;
    checkoutRequestSchema.parse(contractBody);
    return one<Receipt>('/api/v1/checkout', { method: 'POST', json: body, idempotencyKey: body.idempotencyKey });
  },
  listOrders: (p) => allPages<Order>('/api/v1/orders', { storeId: p.storeId, from: p.from, to: p.to }),
  getOrder: (id) => one<Order>(`/api/v1/orders/${id}`),
  getReceipt: (id) => one<Receipt>(`/api/v1/orders/${id}/receipt`),
  returnOrder: (id, body: ReturnBody) => one<Order>(`/api/v1/orders/${id}/returns`, { method: 'POST', json: body, idempotencyKey: body.idempotencyKey }),
  reportSummary: (p) => one<ReportSummary>(`/api/v1/reports/summary${qs(p)}`),
  reportProducts: (p) => many<ProductReportRow>(`/api/v1/reports/products${qs(p)}`),
  listCustomers: (search) => allPages<Customer>('/api/v1/customers', { search }),
  getCustomer: (id) => one<Customer>(`/api/v1/customers/${id}`),
  createCustomer: (body) => one<Customer>('/api/v1/customers', { method: 'POST', json: body }),
  updateCustomer: (id, body) => one<Customer>(`/api/v1/customers/${id}`, { method: 'PATCH', json: body }),
  wooStatus: () => one<WooStatus>('/api/v1/integrations/woocommerce/status'),
  wooConnect: (body) => one<WooStatus>('/api/v1/integrations/woocommerce/connect', { method: 'POST', json: body }),
  wooSync: async () => { await call('/api/v1/integrations/woocommerce/sync', { method: 'POST' }); },
  wooEvents: () => many<WooEvent>('/api/v1/integrations/woocommerce/events'),
};

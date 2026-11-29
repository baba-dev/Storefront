import { apiRequest, StorefrontApiError } from '../lib/api';
import type {
  Api, Category, CheckoutBody, Customer, ImportPreview, InventoryItem, InventoryMovement, Me, One, Order, Organization, Page, Product,
  ProductReportRow, Receipt, Register, RegisterSession, ReportSummary, ReturnBody, Store, TeamMember, Transfer, Variant, WooEvent, WooStatus,
} from './types';
import { checkoutRequestSchema } from '@storefront/contracts';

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

const adoptMe = (me: Me): Me => { csrfToken = me.csrfToken ?? csrfToken; return me; };

export const liveApi: Api = {
  mode: 'live',
  me: async () => adoptMe(await one<Me>('/api/v1/auth/me')),
  login: async (body) => { await call('/api/v1/auth/login', { method: 'POST', json: body }); return adoptMe(await one<Me>('/api/v1/auth/me')); },
  register: async (body) => { await call('/api/v1/auth/register', { method: 'POST', json: body }); return adoptMe(await one<Me>('/api/v1/auth/me')); },
  logout: async () => { try { await call('/api/v1/auth/logout', { method: 'POST' }); } finally { csrfToken = undefined; } },
  // No password-recovery endpoint exists in the v1 contract yet; this surfaces a truthful error instead of faking success.
  requestPasswordReset: async (email) => { await call('/api/v1/auth/password-reset', { method: 'POST', json: { email } }); },
  getOrganization: () => one<Organization>('/api/v1/organization'),
  updateOrganization: (body) => one<Organization>('/api/v1/organization', { method: 'PATCH', json: body }),
  listStores: () => many<Store>('/api/v1/stores'),
  createStore: (body) => one<Store>('/api/v1/stores', { method: 'POST', json: body }),
  updateStore: (id, body) => one<Store>(`/api/v1/stores/${id}`, { method: 'PATCH', json: body }),
  listRegisters: () => many<Register>('/api/v1/registers'),
  createRegister: (body) => one<Register>('/api/v1/registers', { method: 'POST', json: body }),
  listTeam: () => many<TeamMember>('/api/v1/team'),
  inviteMember: (body) => one<TeamMember>('/api/v1/team/invitations', { method: 'POST', json: body }),
  updateMember: (id, body) => one<TeamMember>(`/api/v1/team/${id}`, { method: 'PATCH', json: body }),
  listCategories: () => many<Category>('/api/v1/categories'),
  createCategory: (name) => one<Category>('/api/v1/categories', { method: 'POST', json: { name } }),
  listAllProducts: (params) => allPages<Product>('/api/v1/products', { search: params?.search, categoryId: params?.categoryId }),
  getProduct: (id) => one<Product>(`/api/v1/products/${id}`),
  createProduct: (body) => one<Product>('/api/v1/products', { method: 'POST', json: body }),
  updateProduct: (id, body) => one<Product>(`/api/v1/products/${id}`, { method: 'PATCH', json: body }),
  createVariant: (body) => one<Variant>('/api/v1/variants', { method: 'POST', json: body }),
  updateVariant: (id, body) => one<Variant>(`/api/v1/variants/${id}`, { method: 'PATCH', json: body }),
  findVariantByCode: async (code) => {
    const byBarcode = await many<Variant>(`/api/v1/variants${qs({ barcode: code })}`);
    if (byBarcode[0]) return byBarcode[0];
    return (await many<Variant>(`/api/v1/variants${qs({ sku: code })}`))[0] ?? null;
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

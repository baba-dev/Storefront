import { expect, type APIRequestContext } from '@playwright/test';

/**
 * Isolated tenants in the LOCAL Worker only. APIRequestContext owns a cookie jar;
 * never provide an external baseURL or reusable credentials.
 */
export type Merchant = { id: string; organizationId: string; storeId: string; registerId: string; csrfToken: string; email: string };
const prefix = '/api/v1';
const fail = async (response: { status(): number; text(): Promise<string> }) =>
  'HTTP ' + response.status() + ': ' + (await response.text()).slice(0, 500);
export async function registerMerchant(api: APIRequestContext, label = 'Worker Test'): Promise<Merchant> {
  const nonce = crypto.randomUUID().slice(0, 8);
  const email = 'worker-' + nonce + '@storefront.test';
  const response = await api.post(prefix + '/auth/register', {
    data: { email, password: 'worker-local-testing-123456', organizationName: label + '-' + nonce,
      storeName: 'Local Test Store', currency: 'INR' },
  });
  expect(response.status(), await fail(response)).toBe(201);
  const { data } = await response.json();
  expect(data.csrfToken).toBeTruthy();
  expect(data.organizationId).toBeTruthy();
  expect(data.storeId).toBeTruthy();
  expect(data.registerId).toBeTruthy();
  return { ...data, email } as Merchant;
}
export async function post<T>(api: APIRequestContext, path: string, data: unknown,
  merchant: Merchant, expected = 201, key?: string): Promise<T> {
  const response = await api.post(prefix + path, { data, headers: {
    'x-csrf-token': merchant.csrfToken, ...(key ? { 'idempotency-key': key } : {}),
  } });
  expect(response.status(), await fail(response)).toBe(expected);
  return (await response.json()) as T;
}
export async function put<T>(api: APIRequestContext,path:string,data:unknown,merchant:Merchant,expected=200):Promise<T>{
  const response=await api.put(prefix+path,{data,headers:{'x-csrf-token':merchant.csrfToken}});
  expect(response.status(),await fail(response)).toBe(expected);return await response.json() as T;
}
export async function get<T>(api: APIRequestContext, path: string, expected = 200): Promise<T> {
  const response = await api.get(prefix + path);
  expect(response.status(), await fail(response)).toBe(expected);
  return (await response.json()) as T;
}
export async function createStockedVariant(api: APIRequestContext, merchant: Merchant, quantity: number) {
  const sku = 'WORKER-' + crypto.randomUUID().slice(0, 8);
  const product = await post<{data:{id:string;variantId:string}}>(api, '/products', {
    name: 'Worker Checkout Product', sku, priceMinor: 2500, currency: 'INR', taxRateBps: 0,
  }, merchant);
  await post(api, '/inventory/adjustments', {
    storeId: merchant.storeId, variantId: product.data.variantId,
    delta: quantity, reason: 'Local Worker fixture stock',
  }, merchant);
  return product.data.variantId;
}
export async function openRegister(api: APIRequestContext, merchant: Merchant, openingCashMinor = 10000) {
  const opened = await post<{data:{id:string}}>(api, '/register-sessions/open', {
    registerId: merchant.registerId, openingCashMinor,
  }, merchant);
  return opened.data.id;
}
export function checkoutPayload(shift: string, variant: string, quantity = 1,
  key = crypto.randomUUID()) {
  return {
    registerSessionId: shift, idempotencyKey: key,
    lines: [{ variantId: variant, quantity }],
    tender: { method: 'cash' as const, amountMinor: 2500 * quantity },
  };
}

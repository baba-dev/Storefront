import { expect, test } from '@playwright/test';
import { createStockedVariant, get, openRegister, registerMerchant } from './support';

test('browser recovers a server-committed sale after losing the HTTP response', async ({ page }) => {
  // The fixture authenticates through the REAL local Worker using the browser's cookie jar.
  const owner = await registerMerchant(page.request, 'Lost Response');
  const variant = await createStockedVariant(page.request, owner, 3);
  await openRegister(page.request, owner);
  await page.goto('/pos');
  const product = page.getByRole('button', { name: /Worker Checkout Product/ });
  await expect(product).toBeVisible();
  await product.click();
  const sentKeys: string[] = [];
  let aborted = false;
  await page.route('**/api/v1/checkout', async route => {
    const request = route.request();
    sentKeys.push(request.headers()['idempotency-key'] ?? '');
    if (!aborted) {
      aborted = true;
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      // Server has already committed, but the browser never sees the response.
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  await page.getByTestId('pay').click();
  await page.getByTestId('charge').click();
  await expect(page.getByRole('heading', {name:'Payment not confirmed'})).toBeVisible();
  await expect(page.getByRole('heading', {name:'Payment recorded'})).toHaveCount(0);
  const before = await get<{data:Array<{id:string}>}>(
    page.request, '/orders?storeId='+owner.storeId);
  expect(before.data).toHaveLength(1);
  await page.getByRole('button', {name:'Retry safely'}).click();
  await expect(page.getByRole('heading', {name:'Payment recorded'})).toBeVisible();
  expect(sentKeys).toHaveLength(2);
  expect(sentKeys[0]).toBeTruthy();
  expect(new Set(sentKeys).size).toBe(1);
  const after = await get<{data:Array<{id:string}>}>(
    page.request, '/orders?storeId='+owner.storeId);
  expect(after.data.map(o=>o.id)).toEqual(before.data.map(o=>o.id));
  const stock = await get<{data:Array<{variantId:string;quantity:number}>}>(
    page.request, '/inventory?storeId='+owner.storeId);
  expect(stock.data.find(row=>row.variantId===variant)?.quantity).toBe(2);
});

test('expired server session during cart checkout never becomes a recorded payment', async ({ page }) => {
  const owner = await registerMerchant(page.request, 'Session Expired');
  await createStockedVariant(page.request, owner, 2);
  await openRegister(page.request, owner);
  await page.goto('/pos');
  const product = page.getByRole('button', {name:/Worker Checkout Product/});
  await expect(product).toBeVisible();
  await product.click();
  const loggedOut = await page.request.post('/api/v1/auth/logout', {
    headers:{'x-csrf-token':owner.csrfToken},
  });
  expect(loggedOut.status()).toBe(200);
  let checkoutRequests=0;
  page.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname==='/api/v1/checkout')checkoutRequests++;});
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/signin/);
  expect(checkoutRequests).toBe(0);
  expect((await page.request.get('/api/v1/orders')).status()).toBe(401);
});

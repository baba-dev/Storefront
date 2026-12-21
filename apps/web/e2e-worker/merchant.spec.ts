import { expect, test, type Page } from '@playwright/test';
import { registerMerchant, openRegister, post, put, get } from './support';

const password = 'local-test-passphrase-2026';
async function api(page: Page, path: string) {
  const response = await page.request.get('/api/v1' + path);
  expect(response.ok(), path + ' HTTP ' + response.status()).toBeTruthy();
  return (await response.json()).data;
}
test('real merchant signup, catalog, cash sale, receipt and reconciliation', async ({ page }) => {
  const suffix = crypto.randomUUID().slice(0, 8);
  await page.goto('/signup');
  await page.getByLabel('Business name').fill('Worker Shop ' + suffix);
  await page.getByLabel('Your name').fill('Test Owner');
  await page.getByLabel('Work email').fill('worker-' + suffix + '@storefront.test');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect.poll(async () => (await page.request.get('/api/v1/auth/me')).status()).toBe(200);
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Merchant identity' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Tax configuration' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Store ready.')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Register ready.')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('CSV data').fill('name,sku,price,stock\nWorker mug,MUG-' + suffix + ',25.00,2');
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByText('1 ready, 0 with problems.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 products' }).click();
  await page.getByLabel(/Opening cash/).fill('100');
  await page.getByRole('button', { name: /Open shift/ }).click();
  await expect(page.getByRole('button', { name: /Worker mug/ })).toBeVisible();
  await page.getByRole('button', { name: /Worker mug/ }).click();
  await page.getByRole('button', { name: /^Quantity 1\. Edit/ }).click();
  await page.getByRole('dialog').getByRole('button',{name:'3',exact:true}).click();
  await expect(page.getByRole('button',{name:'Set to 3'})).toBeDisabled();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  const other=await page.context().newPage();
  try {
    await other.goto('/pos');
    await expect(other.getByText('Register open in another tab')).toBeVisible();
    await expect(other.getByTestId('pay')).toHaveCount(0);
    await expect(page.getByTestId('cart-count')).toHaveText('1 item');
  } finally {await other.close();}
  await page.getByTestId('pay').click();
  const committed = page.waitForResponse(r => r.url().endsWith('/api/v1/checkout') && r.request().method() === 'POST');
  await page.getByTestId('charge').click();
  const response = await committed;
  expect(response.status()).toBe(201);
  const sale = (await response.json()).data;
  const sent = response.request().postDataJSON();
  expect(await response.request().headerValue('idempotency-key')).toBe(sent.idempotencyKey);
  expect(await response.request().headerValue('x-csrf-token')).toBeTruthy();
  expect(JSON.stringify(sent)).not.toMatch(/priceMinor|totalMinor|taxMinor|organizationId|storeId|unitPrice/);
  await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
  await expect(page.getByTestId('receipt')).toBeVisible();
  const order = await api(page, '/orders/' + sale.id);
  expect(order.totalMinor).toBe(2500);
  expect(order.items).toHaveLength(1);
  const inventory = await api(page, '/inventory?storeId=' + order.storeId);
  expect(inventory.find((r: {variantId: string}) => r.variantId === order.items[0].variantId)?.quantity).toBe(1);
  await page.getByRole('button', { name: 'New sale' }).click();
  await page.getByRole('button', { name: 'Shift options' }).click();
  await page.getByRole('menuitem', { name: 'Close shift…' }).click();
  await page.getByLabel(/Counted cash/).fill('125');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await expect(page.getByTestId('shift-report')).toContainText('Cash balanced');
  const summary = await api(page, '/register-sessions/' + order.registerSessionId + '/summary');
  expect(summary.expectedCashMinor).toBe(12500);
  expect(summary.cashDifferenceMinor).toBe(0);
  expect((await api(page, '/reports/summary')).orderCount).toBe(1);
});

test('anonymous browser cannot read merchant data', async ({ page }) => {
  await page.goto('/pos');
  await expect(page).toHaveURL(/\/signin/);
  expect((await page.request.get('/api/v1/orders')).status()).toBe(401);
});

test('mobile wallet adjustment and points plus credit checkout settle without drawer cash',async({page})=>{
  const api=page.request,m=await registerMerchant(api,'Customer wallet');
  await post(api,'/team/me/pin',{pin:'2468'},m,200);
  await put(api,'/loyalty',{enabled:true,pointsPerMajorUnit:1,redeemValueMinorPerPoint:10,minRedeemPoints:10},m);
  const customer=await post<{data:{id:string}}>(api,'/customers',{name:'Nisha Rao'},m);
  const path='/customers/'+customer.data.id+'/wallet',idempotencyKey=crypto.randomUUID();
  await post(api,path+'/adjustments',{storeId:m.storeId,unit:'points',delta:350,revision:0,
    reason:'Welcome points',pin:'2468',idempotencyKey},m,201,idempotencyKey);
  const item=await post<{data:{variantId:string}}>(api,'/products',{name:'Summer Linen',priceMinor:42500,currency:'INR',taxRateBps:0},m);
  await post(api,'/inventory/adjustments',{storeId:m.storeId,delta:10,reason:'Inventory count',variantId:item.data.variantId},m);
  const shift=await openRegister(api,m,0);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/customers');
  await page.getByText('Nisha Rao').first().click();
  await page.getByRole('button',{name:'Adjust balance'}).click();
  await page.getByLabel('Amount (INR)').fill('450');
  await page.getByLabel('Reason',{exact:true}).fill('Opening credit');
  await page.getByLabel('Your register PIN').fill('2468');
  await page.getByRole('button',{name:'Confirm adjustment'}).click();
  await expect(page.getByText('Opening credit')).toBeVisible();
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await page.setViewportSize({width:1360,height:920});
  await page.goto('/pos');
  await page.getByText('Summer Linen',{exact:true}).first().click();
  await page.getByRole('button',{name:'Add customer'}).click();
  await page.getByPlaceholder('Search customers').fill('Nis');
  await page.getByText('Nisha Rao').first().click();
  await page.getByTestId('pay').click();
  await page.getByText('Use max').click();
  await page.getByText('Use credit').click();
  await expect(page.getByTestId('charge')).toHaveText('Complete sale');
  await page.getByTestId('charge').click();
  await expect(page.getByText('Credit after sale')).toContainText('60.00');
  await expect(page.getByText('Points after sale')).toContainText('0');
  const summary=await get<{data:{expectedCashMinor:number}}>(api,'/register-sessions/'+shift+'/summary');
  expect(summary.data.expectedCashMinor).toBe(0);
});

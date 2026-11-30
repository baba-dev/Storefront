import { expect, test, type Page } from '@playwright/test';
import { createMockApi } from './fixtures/mock-api';

async function signIn(page: Page, opts: Parameters<typeof createMockApi>[0] = {}) {
  const api = createMockApi({ hasOrg: true, ...opts }); await api.install(page);
  await page.goto('/signin');
  await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  return api;
}

test.describe('inventory transfers (server list)', () => {
  test('send, see it in the server list as in transit, receive it', async ({ page }) => {
    const api = await signIn(page, { twoStores: true });
    await page.goto('/inventory');
    await page.getByRole('tab', { name: 'Transfers' }).click();
    await page.getByLabel('Send to').selectOption({ label: 'Annex' });
    await page.getByRole('combobox', { name: 'Item to transfer' }).click();
    await page.getByRole('option', { name: /Mock mug/ }).click();
    await page.getByLabel('Quantity').fill('25');
    await expect(page.getByText('Only 20 on hand here.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send transfer' })).toBeDisabled();
    await page.getByLabel('Quantity').fill('3');
    await page.getByRole('button', { name: 'Send transfer' }).click();
    const post = api.state.requests.find((r) => r.method === 'POST' && r.path === '/inventory/transfers')!;
    expect(post.headers['idempotency-key']).toBe((post.body as { idempotencyKey: string }).idempotencyKey);
    expect(post.body).toMatchObject({ quantity: 3, fromStoreId: '00000000-0000-4000-8000-000000000010' });
    const row = page.getByRole('row', { name: /Main → Annex/ });
    await expect(row).toContainText('3 × Mock mug');
    await expect(row).toContainText('In transit');
    await row.getByRole('button', { name: 'Mark received' }).click();
    await expect(page.getByRole('row', { name: /Main → Annex/ })).toContainText('Received');
  });
});

test.describe('cash in / out', () => {
  test('records a pay-out, validates input and the server includes it in expected cash', async ({ page }) => {
    const api = await signIn(page);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    for (const d of '100') await page.getByRole('group', { name: 'Numeric keypad' }).getByRole('button', { name: d, exact: true }).click();
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Cash in / out…' }).click();
    await page.getByRole('radio', { name: 'Cash out' }).click();
    await page.getByLabel(/Amount/).fill('20');
    await page.getByLabel('Reason').fill('ab');
    await expect(page.getByRole('button', { name: /^Record/ })).toBeDisabled();
    await page.getByLabel('Reason').fill('Bank drop');
    await page.getByRole('button', { name: /^Record/ }).click();
    await expect(page.getByText('Recorded by the server.')).toBeVisible();
    expect(api.state.cashMovements).toEqual([expect.objectContaining({ amountMinor: -2000, reason: 'Bank drop' })]);
    await page.getByRole('button', { name: 'Done' }).click();
    // opening $100 − $20 pay-out = $80 expected → counting 80 balances
    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Close shift…' }).click();
    await page.getByLabel(/Counted cash/).fill('80');
    await page.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByTestId('shift-report')).toContainText('Cash balanced');
  });
});

test.describe('WooCommerce operations', () => {
  test('connect (with recovery hint), sync products, import orders, push stock', async ({ page }) => {
    const api = await signIn(page, { twoStores: true, wooRejectFirst: true });
    await page.goto('/integrations');
    await page.getByLabel(/Store URL/).fill('https://shop.example.test');
    await page.getByLabel(/Consumer key/).fill('ck_test');
    await page.getByLabel(/Consumer secret/).fill('cs_secret_value');
    await page.getByLabel(/Fulfillment store/).selectOption({ label: 'Main' });
    await page.getByRole('button', { name: 'Connect store' }).click();
    await expect(page.getByText('WooCommerce did not accept the API credentials.')).toBeVisible();
    await expect(page.getByText(/create a new key with Read\/Write access/)).toBeVisible();
    await expect(page.getByLabel(/Consumer secret/)).toHaveValue(''); // secret cleared after a failure
    await page.getByLabel(/Consumer secret/).fill('cs_secret_value');
    await page.getByRole('button', { name: 'Connect store' }).click();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    expect(api.state.requests.filter((r) => r.path === '/integrations/woocommerce/connect').pop()!.body).toMatchObject({ fulfillmentStoreId: '00000000-0000-4000-8000-000000000010' });
    await expect(page.getByText('Physical stock')).toBeVisible();

    await page.getByRole('button', { name: 'Sync products' }).click();
    await expect(page.getByText(/2 created, 1 updated, 0 skipped \(page 1\)/)).toBeVisible();
    await page.getByRole('button', { name: 'Continue with page 2' }).click();
    await expect(page.getByText(/\(page 2\)/)).toBeVisible();

    await page.getByRole('button', { name: 'Import orders' }).click();
    await expect(page.getByText(/1 imported, 0 already imported/)).toBeVisible();
    const row = page.getByRole('row', { name: /#900/ });
    await expect(row).toContainText('reserved');

    await page.getByRole('button', { name: 'Push stock to WooCommerce' }).click();
    await expect(page.getByText(/3 of 4 products updated/)).toBeVisible();
    await expect(page.getByText(/WooCommerce product ids: 77/)).toBeVisible();
  });

  test('without a fulfillment store, stock push is disabled and explained', async ({ page }) => {
    await signIn(page);
    await page.goto('/integrations');
    await page.getByLabel(/Store URL/).fill('https://shop.example.test');
    await page.getByLabel(/Consumer key/).fill('ck_test');
    await page.getByLabel(/Consumer secret/).fill('cs_secret_value');
    await page.getByRole('button', { name: 'Connect store' }).click();
    await expect(page.getByText('No fulfillment store.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Push stock to WooCommerce' })).toBeDisabled();
    await page.getByRole('button', { name: 'Import orders' }).click();
    await expect(page.getByRole('row', { name: /#900/ })).toContainText('not mapped');
  });
});

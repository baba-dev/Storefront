import { expect, test, type Page } from '@playwright/test';
import { createMockApi } from './fixtures/mock-api';

async function openRegister(page: Page) {
  await page.goto('/signin');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/signin/);
  await page.goto('/pos');
  await page.getByLabel('Register').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Open shift' }).click();
}
const bootstrapPages = (api: ReturnType<typeof createMockApi>) =>
  api.state.requests.filter((r) => r.path === '/pos/bootstrap' && r.method === 'GET').length;

test.describe('progressive register catalog', () => {
  test('the register is usable after the first page and the rest fills in', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, extraProducts: 249, bootstrapPageSize: 100, bootstrapPageDelayMs: 1500 });
    await api.install(page);
    await openRegister(page);
    await expect(page.getByRole('button', { name: /Mock mug/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading full catalog…' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Loading full catalog…' })).toHaveCount(0, { timeout: 15_000 });
    expect(bootstrapPages(api)).toBe(3);
    await page.getByLabel('Search products by name, SKU or barcode').fill('Bulk item 0249');
    await expect(page.getByRole('button', { name: /Bulk item 0249/ })).toBeVisible();
  });

  test('a scan for a product that has not loaded yet still adds it through the server lookup', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, extraProducts: 249, bootstrapPageSize: 100, bootstrapPageDelayMs: 6000 });
    await api.install(page);
    await openRegister(page);
    await expect(page.getByRole('status').filter({ hasText: 'Loading full catalog…' })).toBeVisible();
    const search = page.getByLabel('Search products by name, SKU or barcode');
    await search.fill('2000000000249');
    await search.press('Enter');
    await expect(page.getByTestId('cart-line').filter({ hasText: 'BULK-0249' })).toHaveCount(1);
  });

  test('a failure after the first page keeps the register usable and offers Retry', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, extraProducts: 249, bootstrapPageSize: 100, bootstrapFailAfterPages: 1 });
    await api.install(page);
    await openRegister(page);
    await expect(page.getByText('Catalog is incomplete.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Mock mug/ })).toBeVisible();
    api.state.bootstrapFailAfterPages = undefined;
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText('Catalog is incomplete.')).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Loading full catalog…' })).toHaveCount(0, { timeout: 15_000 });
  });
});

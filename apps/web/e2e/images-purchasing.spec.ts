import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createMockApi } from './fixtures/mock-api';
import { enterDemo } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const VARIANT = '00000000-0000-4000-8000-000000000600';

async function signIn(page: Page, opts: Parameters<typeof createMockApi>[0] = {}) {
  const api = createMockApi({ hasOrg: true, ...opts }); await api.install(page);
  await page.goto('/signin');
  await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  return api;
}

test.describe('product photos', () => {
  async function openProduct(page: Page) {
    await page.goto('/products');
    await page.getByRole('row', { name: /Mock mug/ }).click();
    await expect(page.getByRole('dialog', { name: 'Edit product' })).toBeVisible();
  }
  test('upload, preview, replace and remove (PATCH imageAssetId)', async ({ page }) => {
    const api = await signIn(page);
    await openProduct(page);
    const dialog = page.getByRole('dialog', { name: 'Edit product' });
    await dialog.getByLabel('Choose a product photo').setInputFiles({ name: 'mug.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Photo updated')).toBeVisible();
    expect(api.state.mediaUploads).toEqual([{ contentType: 'image/png', size: PNG.length }]);
    const patch = api.state.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/products/')).pop()!;
    expect(patch.body).toEqual({ imageAssetId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(patch.headers['x-csrf-token']).toBeTruthy();
    await expect(dialog.locator('img[src^="/api/v1/media/"]')).toHaveCount(1);
    await expect(dialog.getByRole('button', { name: 'Replace photo' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByText('Photo removed')).toBeVisible();
    expect(api.state.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/products/')).pop()!.body).toEqual({ imageAssetId: null });
    await expect(dialog.locator('img[src^="/api/v1/media/"]')).toHaveCount(0);
  });
  test('wrong type and oversize files are rejected before any upload', async ({ page }) => {
    const api = await signIn(page);
    await openProduct(page);
    const input = page.getByRole('dialog', { name: 'Edit product' }).getByLabel('Choose a product photo');
    await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByText('Use a PNG, JPEG or WebP image.')).toBeVisible();
    await input.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
    await expect(page.getByText(/up to 2 MB/).first()).toBeVisible();
    expect(api.state.mediaUploads).toHaveLength(0);
  });
  test('missing media storage is explained, not shown as a generic outage', async ({ page }) => {
    await signIn(page, { noStorage: true });
    await openProduct(page);
    await page.getByRole('dialog', { name: 'Edit product' }).getByLabel('Choose a product photo').setInputFiles({ name: 'mug.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText(/has not been set up for photo uploads yet/)).toBeVisible();
  });
});

test.describe('purchasing', () => {
  test('suppliers: validation, create, edit', async ({ page }) => {
    const api = await signIn(page);
    await page.goto('/purchasing');
    await page.getByRole('tab', { name: 'Suppliers' }).click();
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await page.getByLabel(/^Name/).fill('A');
    await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await page.getByLabel(/^Name/).fill('Acme Wholesale');
    await page.getByLabel('Email').fill('not-an-email');
    await expect(page.getByText('Enter a valid email')).toBeVisible();
    await page.getByLabel('Email').fill('sales@acme.test');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('row', { name: /Acme Wholesale/ })).toContainText('sales@acme.test');
    expect(api.state.requests.find((r) => r.method === 'POST' && r.path === '/suppliers')!.body).toMatchObject({ name: 'Acme Wholesale', email: 'sales@acme.test', phone: null });
    await page.getByRole('row', { name: /Acme Wholesale/ }).click();
    await page.getByLabel('Phone').fill('555 0100');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('row', { name: /Acme Wholesale/ })).toContainText('555 0100');
  });

  async function makeOrder(page: Page) {
    await page.goto('/purchasing');
    await page.getByRole('tab', { name: 'Suppliers' }).click();
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await page.getByLabel(/^Name/).fill('Acme Wholesale');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('tab', { name: 'Purchase orders' }).click();
    await page.getByRole('button', { name: 'New purchase order' }).click();
    const dlg = page.getByRole('dialog', { name: 'New purchase order' });
    await dlg.getByLabel('Supplier').selectOption({ label: 'Acme Wholesale' });
    await dlg.getByRole('combobox', { name: 'Item to order' }).click();
    await page.getByRole('option', { name: /Mock mug/ }).click();
    await dlg.getByLabel('Quantity').fill('10');
    await dlg.getByLabel(/Unit cost/).fill('5.00');
    await dlg.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dlg.getByRole('list', { name: 'Order items' })).toContainText('10 × $5.00 = $50.00');
    await dlg.getByRole('button', { name: /Create order/ }).click();
    await expect(page.getByRole('dialog', { name: 'Purchase order' })).toBeVisible();
  }

  test('create an order, receive part then the rest; stock follows the server', async ({ page }) => {
    const api = await signIn(page);
    await makeOrder(page);
    const po = page.getByRole('dialog', { name: 'Purchase order' });
    await expect(po.locator('.sf-badge', { hasText: 'Ordered' })).toBeVisible();
    const input = po.getByLabel(/Receive quantity/);
    await input.fill('11');
    await expect(po.getByText("A quantity is more than what's still outstanding.")).toBeVisible();
    await expect(po.getByRole('button', { name: /^Receive/ })).toBeDisabled();
    await input.fill('4');
    await po.getByRole('button', { name: /^Receive 4 units/ }).click();
    await expect(po.locator('.sf-badge', { hasText: 'Partly received' })).toBeVisible();
    const first = api.state.requests.filter((r) => r.path.endsWith('/receive')).pop()!;
    expect(first.headers['idempotency-key']).toBe((first.body as { idempotencyKey: string }).idempotencyKey);
    expect(api.state.stock.get(VARIANT)).toBe(24);
    await po.getByRole('button', { name: 'Fill remaining' }).click();
    await po.getByRole('button', { name: /^Receive 6 units/ }).click();
    await expect(po.locator('.sf-badge', { hasText: /^Received$/ })).toBeVisible();
    expect(api.state.stock.get(VARIANT)).toBe(30);
    expect(new Set(api.state.requests.filter((r) => r.path.endsWith('/receive')).map((r) => r.headers['idempotency-key'])).size).toBe(2); // fresh key per receipt
    await expect(po.getByText(/nothing more can be received/)).toBeVisible();
  });

  test('a lost receipt response is retried with the SAME key and stock is added once', async ({ page }) => {
    const api = await signIn(page);
    await makeOrder(page);
    const po = page.getByRole('dialog', { name: 'Purchase order' });
    await po.getByLabel(/Receive quantity/).fill('5');
    api.state.dropNextReceiveResponse = true;
    await po.getByRole('button', { name: /^Receive 5 units/ }).click();
    await expect(po.getByText('Not confirmed — retry is safe.')).toBeVisible();
    await po.getByRole('button', { name: 'Retry safely' }).click();
    await expect(po.locator('.sf-badge', { hasText: 'Partly received' })).toBeVisible();
    const keys = api.state.requests.filter((r) => r.path.endsWith('/receive')).map((r) => r.headers['idempotency-key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(api.state.stock.get(VARIANT)).toBe(25); // 20 + 5, not 30
  });

  test('cashiers do not get Purchasing', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Demo tools' }).click();
    await page.getByLabel('Act as role').selectOption('cashier');
    await page.reload();
    await expect(page.getByRole('link', { name: 'Purchasing' })).toHaveCount(0);
    await page.goto('/purchasing');
    await expect(page.getByText("You don't have access to this area")).toBeVisible();
  });

  test('demo sandbox: full purchasing flow works', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/purchasing');
    await page.getByRole('tab', { name: 'Suppliers' }).click();
    await page.getByRole('button', { name: 'Add supplier' }).click();
    await page.getByLabel(/^Name/).fill('Demo Supplier');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('tab', { name: 'Purchase orders' }).click();
    await page.getByRole('button', { name: 'New purchase order' }).click();
    const dlg = page.getByRole('dialog', { name: 'New purchase order' });
    await dlg.getByLabel('Supplier').selectOption({ label: 'Demo Supplier' });
    await dlg.getByRole('combobox', { name: 'Item to order' }).click();
    await page.getByRole('option', { name: /Notebook/ }).click();
    await dlg.getByLabel('Quantity').fill('5');
    await dlg.getByLabel(/Unit cost/).fill('100');
    await dlg.getByRole('button', { name: 'Add', exact: true }).click();
    await dlg.getByRole('button', { name: /Create order/ }).click();
    const po = page.getByRole('dialog', { name: 'Purchase order' });
    await po.getByRole('button', { name: 'Fill remaining' }).click();
    await po.getByRole('button', { name: /^Receive 5 units/ }).click();
    await expect(po.locator('.sf-badge', { hasText: /^Received$/ })).toBeVisible();
  });
});

test.describe('barcode import association & label studio', () => {
  test('associates barcodes via lightweight SKU->Barcode sheet and renders vector EAN-13 stickers', async ({ page }) => {
    const api = await signIn(page);
    await page.goto('/products');

    // Associate barcode by SKU without requiring price column
    await page.getByRole('button', { name: 'Import Excel / CSV' }).click();
    const impDlg = page.getByRole('dialog', { name: 'Import products from Excel or CSV' });
    await impDlg.getByLabel('Import workflow').selectOption('barcode_association');
    await impDlg.getByLabel('CSV data').fill('SKU,Barcode\nMUG-1,42\n');
    await impDlg.getByRole('button', { name: 'Preview' }).click();
    await expect(impDlg.getByText('1 ready, 0 with problems.')).toBeVisible();
    await impDlg.getByRole('button', { name: 'Associate 1 barcodes' }).click();
    const barcodeReq = api.state.requests.find((r) => {
      const b = r.body as { dryRun?: boolean; items?: Array<{ sku?: string; barcode?: string }> } | undefined;
      return r.method === 'POST' && r.path === '/catalog/barcodes' && b?.dryRun === false;
    });
    const reqBody = barcodeReq?.body as { items?: Array<{ sku?: string; barcode?: string }> } | undefined;
    expect(reqBody?.items?.[0]?.sku).toBe('MUG-1');
    expect(reqBody?.items?.[0]?.barcode).toMatch(/^000000000042\d$/);

    // Open Barcode & sticker label studio and confirm vector EAN-13 SVG renders, portal & WCAG AA accessibility pass
    await page.getByRole('button', { name: 'Print labels' }).click();
    const studio = page.getByRole('dialog', { name: 'Barcode & sticker label studio' });
    await expect(studio).toBeVisible();
    await expect(studio.getByRole('img', { name: /Barcode .*EAN13/i }).first()).toBeVisible();
    await studio.getByLabel('Paper / sticker preset').selectOption('a4_24');
    await expect(studio.getByText('63.5 × 33.9 mm · 3 per row')).toBeVisible();
    await expect(page.locator('.label-sheet')).toHaveCount(1);
    const axe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(axe.violations).toEqual([]);
  });
});

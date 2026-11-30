import { expect, test } from '@playwright/test';

const trace = Math.random().toString(36).slice(2, 8);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('real Worker: supplier → purchase order → partial then full receipt → stock; product photo', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Business name').fill(`Buy Fixture ${trace}`);
  await page.getByLabel('Your name').fill('Buyer');
  await page.getByLabel('Work email').fill(`buyer-${trace}@storefront.test`);
  await page.getByLabel('Password').fill('passphrase-for-tests-12345');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();

  // a product to buy
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).click();
  const sheet = page.getByRole('dialog', { name: 'New product' });
  await sheet.getByLabel(/^Name/).fill('Bulk Widget');
  await sheet.getByLabel('SKU').fill(`BW-${trace}`);
  await sheet.getByLabel('Barcode').fill(`77${Date.now().toString().slice(-11)}`);
  await sheet.getByLabel(/^Price \(/).fill('25.00');
  await sheet.getByLabel(/Tax rate/).fill('0');
  await sheet.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('cell', { name: /Bulk Widget/ }).first()).toBeVisible();

  // photo: either stored (R2 bound) or a clear "not configured" message (current default config)
  await page.getByRole('row', { name: /Bulk Widget/ }).click();
  const edit = page.getByRole('dialog', { name: 'Edit product' });
  await edit.getByLabel('Choose a product photo').setInputFiles({ name: 'w.png', mimeType: 'image/png', buffer: PNG });
  const stored = edit.locator('img[src^="/api/v1/media/"]');
  const notConfigured = edit.getByText(/has not been set up for photo uploads yet/);
  await expect(stored.or(notConfigured)).toBeVisible();
  if (await stored.count()) {
    await expect.poll(() => stored.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true); // authenticated GET /media/:id really serves it
    await edit.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(edit.locator('img[src^="/api/v1/media/"]')).toHaveCount(0);
  }
  await edit.getByRole('button', { name: 'Cancel' }).click();

  // supplier + purchase order
  await page.goto('/purchasing');
  await page.getByRole('tab', { name: 'Suppliers' }).click();
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await page.getByLabel(/^Name/).fill('Real Supply Co');
  await page.getByLabel('Email').fill('orders@realsupply.test');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('row', { name: /Real Supply Co/ })).toBeVisible();

  await page.getByRole('tab', { name: 'Purchase orders' }).click();
  await page.getByRole('button', { name: 'New purchase order' }).click();
  const dlg = page.getByRole('dialog', { name: 'New purchase order' });
  await dlg.getByLabel('Supplier').selectOption({ label: 'Real Supply Co' });
  await dlg.getByRole('combobox', { name: 'Item to order' }).click();
  await page.getByRole('option', { name: /Bulk Widget/ }).click();
  await dlg.getByLabel('Quantity').fill('10');
  await dlg.getByLabel(/Unit cost/).fill('12.50');
  await dlg.getByRole('button', { name: 'Add', exact: true }).click();
  await dlg.getByRole('button', { name: /Create order/ }).click();

  const po = page.getByRole('dialog', { name: 'Purchase order' });
  await po.getByLabel(/Receive quantity/).fill('4');
  await po.getByRole('button', { name: /^Receive 4 units/ }).click();
  await expect(po.locator('.sf-badge', { hasText: 'Partly received' })).toBeVisible();
  await po.getByRole('button', { name: 'Fill remaining' }).click();
  await po.getByRole('button', { name: /^Receive 6 units/ }).click();
  await expect(po.locator('.sf-badge', { hasText: /^Received$/ })).toBeVisible();
  await po.getByRole('button', { name: 'Close', exact: true }).first().click();

  // stock really increased on the server and the ledger says why
  await page.goto('/inventory');
  await expect(page.getByRole('row', { name: /Bulk Widget/ })).toContainText('10');
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('row', { name: /purchase receipt/ }).first()).toBeVisible();
});

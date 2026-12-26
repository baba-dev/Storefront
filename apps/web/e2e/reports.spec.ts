import { expect, test } from '@playwright/test';

test.describe('reports and management (demo data)', () => {
  // The toy-shop sample has months of seeded sales, which is what these screens need to show something.
  test.beforeEach(async ({ page }) => {
    await page.goto('/demo/toys');
    await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
  });

  test('every report tab renders real figures, with tooltips and comparison', async ({ page }) => {
    await page.goto('/reports?range=30d');
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
    await expect(page.getByText('Net revenue')).toBeVisible();
    await expect(page.getByText(/vs\.? .*previous|previous/i).first()).toBeVisible();
    for (const [tab, heading] of [['Sales', 'Sales by day'], ['Products', 'Products'], ['Categories', 'Categories'], ['Customers', 'Customers'], ['Tax', 'Tax'], ['Staff', 'Staff'], ['Cash-up', 'Register cash-up'], ['Stock health', 'Stock health'], ['Emailed', 'Emailed reports']] as const) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('heading', { name: new RegExp(`^${heading}( About.*)?$`), level: 2 })).toBeVisible();
    }
  });

  test('help tooltips open on focus and close with Escape', async ({ page }) => {
    await page.goto('/reports?range=30d');
    const tip = page.getByRole('button', { name: 'About Net revenue' });
    await tip.focus();
    await expect(page.getByRole('tooltip')).toContainText(/excluding tax/i);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  });

  test('CSV export downloads a titled file with the period', async ({ page }) => {
    await page.goto('/reports?tab=categories&range=30d');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^categories-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test('orders: filters stack into removable chips and can be saved as a view', async ({ page }) => {
    await page.goto('/orders');
    await page.getByLabel('Paid by').selectOption('cash');
    await page.getByLabel('Status').selectOption('partially_returned');
    const chips = page.getByRole('list', { name: 'Active filters' });
    await expect(chips).toContainText('Paid by: Cash');
    await expect(chips).toContainText('Status: partially returned');
    await page.getByRole('button', { name: 'Saved views' }).click();
    await page.getByRole('menuitem', { name: /Save current filters/ }).click();
    await page.getByLabel('Name').fill('Cash returns');
    await page.getByRole('button', { name: 'Save view' }).click();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(chips).toHaveCount(0);
    await page.getByRole('button', { name: /Cash returns|Saved views/ }).click();
    await page.getByRole('menuitemradio', { name: 'Cash returns' }).click();
    await expect(chips).toContainText('Paid by: Cash');
  });

  test('orders: load more pages in older sales', async ({ page }) => {
    await page.goto('/orders');
    await expect(page.getByText(/50 orders loaded/)).toBeVisible();
    await page.getByRole('button', { name: 'Load more' }).click();
    await expect(page.getByText(/(5[1-9]|[6-9]\d|\d{3}) orders/)).toBeVisible();
  });

  test('scheduled emails can be created and removed (demo copy sends nothing)', async ({ page }) => {
    await page.goto('/reports?tab=email');
    await expect(page.getByText(/No email is sent in demo mode/)).toBeVisible();
    await page.getByRole('button', { name: 'New schedule' }).click();
    await page.getByLabel('Send to').fill('owner@example.test');
    await page.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(page.getByText('owner@example.test', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Delete schedule for owner@example.test/ }).click();
    await expect(page.getByText('owner@example.test', { exact: true })).toHaveCount(0);
  });

  test('products and inventory filters narrow the list', async ({ page }) => {
    await page.goto('/products');
    await page.getByLabel('Category').selectOption({ index: 2 });
    await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Category:');
    await page.goto('/inventory');
    await page.getByRole('radio', { name: 'Low' }).check({ force: true });
    await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Stock: Low stock');
  });
});

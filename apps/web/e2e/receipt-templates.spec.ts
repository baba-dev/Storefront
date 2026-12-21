import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

async function openDesigner(page: Page) {
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'Receipts' }).click();
  await expect(page.getByRole('radiogroup', { name: 'Receipt style' })).toBeVisible();
}
async function sellEarbuds(page: Page) {
  await openShift(page);
  await page.getByRole('button', { name: /Wireless earbuds/ }).click();
  await page.getByTestId('pay').click();
  await page.getByTestId('charge').click();
  await expect(page.getByTestId('receipt')).toBeVisible();
}

test.describe('receipt templates', () => {
  test.beforeEach(async ({ page }) => { await enterDemo(page); });

  test('Beautiful: store phone, warranty note, thumbnail and the demo flag appear on the sale receipt', async ({ page }) => {
    await openDesigner(page);
    await page.getByRole('radio', { name: 'Beautiful' }).check();
    await page.getByLabel('Store phone', { exact: true }).fill('+91 98765 43210');
    await page.getByRole('button', { name: 'Save store details' }).click();
    await page.getByLabel('Warranty information').fill('Keep this slip for service claims.');
    await page.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText('Receipt template saved')).toBeVisible();
    await sellEarbuds(page);
    const receipt = page.getByTestId('receipt');
    await expect(receipt).toHaveAttribute('data-preset', 'beautiful');
    await expect(receipt.getByText('DEMO — NOT A REAL SALE')).toBeVisible();
    await expect(receipt).toContainText('+91 98765 43210');
    await expect(receipt).toContainText('Keep this slip for service claims.');
    await expect(receipt).toContainText('True wireless, 24h battery');
    await expect(receipt.locator('img.r-thumb')).toHaveCount(1);
  });

  test('Detailed: A4 default with tax table, signature lines and terms; Simple has no images', async ({ page }) => {
    await openDesigner(page);
    await page.getByRole('radio', { name: 'Detailed Invoice' }).check();
    await page.getByLabel('Terms').fill('No returns after 7 days.');
    await page.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText('Receipt template saved')).toBeVisible();
    await sellEarbuds(page);
    const receipt = page.getByTestId('receipt');
    await expect(page.locator('#paper')).toHaveValue('a4');
    await expect(page.locator('.receipt-sheet[data-paper="a4"] table')).toHaveCount(2); // line table + tax table in the print copy
    await expect(receipt).toContainText('Customer signature');
    await expect(receipt).toContainText('Authorised signatory');
    await expect(receipt).toContainText('No returns after 7 days.');
    await expect(receipt).toContainText('Tax 18%');

    await page.getByRole('button', { name: 'Close' }).click();
    await openDesigner(page);
    await page.getByRole('radio', { name: 'Simple' }).check();
    await page.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText('Receipt template saved')).toBeVisible();
    await expect(page.getByTestId('receipt').locator('img')).toHaveCount(0);
  });

  test('gift receipt stays price-free under Beautiful', async ({ page }) => {
    await openDesigner(page);
    await page.getByRole('radio', { name: 'Beautiful' }).check();
    await page.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText('Receipt template saved')).toBeVisible();
    await sellEarbuds(page);
    await page.getByLabel('Receipt type').selectOption('gift');
    await expect(page.getByTestId('receipt')).toContainText('GIFT RECEIPT');
    await expect(page.getByTestId('receipt')).not.toContainText('TOTAL');
    await expect(page.getByTestId('receipt').locator('img')).toHaveCount(0);
  });

  test('a blocked product image does not break the receipt', async ({ page }) => {
    await openDesigner(page);
    await page.getByRole('radio', { name: 'Beautiful' }).check();
    await page.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText('Receipt template saved')).toBeVisible();
    await page.route('**/*.svg', (route) => route.abort());
    await sellEarbuds(page);
    await expect(page.getByTestId('receipt')).toContainText('Wireless earbuds');
    await expect(page.getByTestId('receipt')).toContainText('TOTAL');
  });

  for (const preset of ['Simple', 'Beautiful', 'Detailed Invoice']) {
    test(`designer has no WCAG 2.1 AA violations — ${preset}`, async ({ page }) => {
      await openDesigner(page);
      await page.getByRole('radio', { name: preset }).check();
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
    });
  }
});

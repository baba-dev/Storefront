import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterDemo, openShift, scan } from './helpers';

const KNOWN = '8901000000011'; // seeded: Wireless earbuds
const UNKNOWN = '9780306406157'; // valid EAN-13 that no demo product owns

async function linkFromToast(page: Page, query: string) {
  await expect(page.locator('.sf-toasts').getByRole('alert')).toContainText(/no product found/i);
  await page.getByRole('button', { name: 'Link…' }).click();
  const sheet = page.getByRole('dialog', { name: 'Code not in your catalog' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('combobox', { name: /find a product/i }).fill(query);
  await expect(sheet.getByRole('listbox', { name: 'Matching products' }).getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Enter');
}
async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`), label).toEqual([]);
}

test.describe('scan and link (demo mode)', () => {
  test('a known code on Products opens that product', async ({ page }) => {
    await enterDemo(page); await page.goto('/products');
    await expect(page.getByRole('row', { name: /Wireless earbuds/ })).toBeVisible();
    await scan(page, KNOWN);
    await expect(page.getByRole('dialog', { name: 'Edit product' })).toBeVisible();
  });

  test('an unknown code on Products is linked as an alternate and the rescan opens the product', async ({ page }) => {
    await enterDemo(page); await page.goto('/products');
    await expect(page.getByRole('row', { name: /Wireless earbuds/ })).toBeVisible();
    await scan(page, UNKNOWN);
    await linkFromToast(page, 'earbuds');
    const dialog = page.getByRole('dialog', { name: 'Edit product' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Alternate codes' })).toContainText(UNKNOWN);
  });

  test('at the register an unknown scan only toasts; linking it adds the item to the cart', async ({ page }) => {
    await enterDemo(page); await openShift(page);
    await scan(page, UNKNOWN);
    await expect(page.getByRole('dialog')).toHaveCount(0); // never a modal over a sale
    await linkFromToast(page, 'earbuds');
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
  });

  test('the product form blocks a code another product already owns', async ({ page }) => {
    await enterDemo(page); await page.goto('/products');
    await page.getByRole('row', { name: /Smart speaker/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit product' });
    await dialog.getByRole('textbox', { name: /^barcode/i }).fill(KNOWN);
    await expect(dialog.getByText(/Already used by/)).toBeVisible();
    await dialog.getByRole('button', { name: /^save/i }).click();
    await expect(dialog.getByText(/barcode: Already used by/)).toBeVisible();
  });
});

test.describe('labels page (demo mode)', () => {
  test('queue from Products, generate a store code, print is enabled, Link mode links and continues', async ({ page }) => {
    await enterDemo(page); await page.goto('/products');
    // free one product's code so there is something to generate
    await page.getByRole('row', { name: /Smart speaker/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit product' });
    await dialog.getByRole('textbox', { name: /^barcode/i }).fill('');
    await dialog.getByRole('button', { name: /^save/i }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('checkbox', { name: 'Select Smart speaker' }).check();
    await page.getByRole('button', { name: 'Print labels' }).click();
    await expect(page).toHaveURL(/\/labels$/);
    await expect(page.getByRole('button', { name: 'Print 1 label' })).toBeDisabled();
    await page.getByRole('button', { name: /generate store code.*smart speaker/i }).click();
    await expect(page.getByRole('list').first().getByText(/^SF[0-9A-HJKMNP-TV-Z]{9}$/)).toBeVisible();
    await page.getByRole('spinbutton', { name: /Copies for Smart speaker/ }).fill('1');
    await expect(page.getByRole('button', { name: 'Print 1 label' })).toBeEnabled();
    // Link mode: scan, link, carry on
    await page.getByRole('tab', { name: 'Link mode' }).click();
    await scan(page, UNKNOWN);
    const sheet = page.getByRole('dialog', { name: 'Code not in your catalog' });
    await sheet.getByRole('combobox', { name: /find a product/i }).fill('earbuds');
    await expect(sheet.getByRole('listbox', { name: 'Matching products' }).getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByText('1 linked this session')).toBeVisible();
  });

  test('labels page and link sheet pass axe with the DEMO banner visible', async ({ page }) => {
    await enterDemo(page); await page.goto('/labels');
    await expect(page.getByRole('heading', { name: 'Print labels' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
    await axe(page, 'labels');
    await scan(page, UNKNOWN);
    await page.getByRole('dialog', { name: 'Code not in your catalog' }).waitFor();
    await page.waitForTimeout(450); // dialog entrance animation
    await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
    await axe(page, 'link sheet');
  });
});

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
test.describe('camera scanning', () => {
  test('with the browser detector, one code lands once and the camera can be closed', async ({ page }) => {
    await page.addInitScript(({ code, formats }) => {
      (window as unknown as { BarcodeDetector: unknown }).BarcodeDetector = class { static async getSupportedFormats() { return formats; } async detect() { return [{ rawValue: code }]; } };
    }, { code: KNOWN, formats: FORMATS });
    await enterDemo(page); await page.goto('/products');
    await expect(page.getByRole('row', { name: /Wireless earbuds/ })).toBeVisible();
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    await expect(page.getByRole('dialog', { name: 'Edit product' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Edit product' }).getByRole('button', { name: /^cancel$/i }).click();
    await page.getByRole('button', { name: 'Close camera' }).click();
    await expect(page.getByRole('dialog', { name: 'Camera scanner' })).toHaveCount(0);
  });

  test('without BarcodeDetector the ZXing engine loads, its wasm is fetched locally and no error shows', async ({ page }) => {
    await page.addInitScript(() => { delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector; });
    const wasm = page.waitForResponse((r) => /zxing.*\.wasm/.test(r.url()) && r.ok(), { timeout: 20_000 });
    await enterDemo(page); await page.goto('/products');
    await page.getByRole('button', { name: 'Scan with camera' }).click();
    await wasm;
    const dock = page.getByRole('dialog', { name: 'Camera scanner' });
    await expect(dock).toBeVisible();
    await expect(dock.locator('.sf-camera-msg')).toHaveCount(0);
    expect(new URL((await wasm).url()).origin).toBe(new URL(page.url()).origin); // never a CDN
    await page.getByRole('button', { name: 'Close camera' }).click();
  });
});

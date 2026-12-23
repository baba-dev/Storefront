import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterDemo, scan } from './helpers';

const UNKNOWN = '9780306406157'; // valid EAN-13 that no demo product owns

async function axe(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}
/** Frees a product's code in the product form so the Barcodes page has something to generate. */
async function clearCode(page: Page, product: RegExp) {
  await page.goto('/products');
  await page.getByRole('row', { name: product }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit product' });
  await dialog.getByRole('textbox', { name: /^barcode/i }).fill('');
  await dialog.getByRole('button', { name: /^save/i }).click();
  await expect(dialog).toBeHidden();
}
const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test.describe('barcodes page (demo mode)', () => {
  test('the sidebar opens the page and /labels no longer offers Link mode', async ({ page }) => {
    await enterDemo(page); await page.goto('/products');
    await page.getByRole('navigation').getByRole('link', { name: 'Barcodes' }).click();
    await expect(page).toHaveURL(/\/barcodes$/);
    await expect(page.getByRole('heading', { name: 'Barcodes' })).toBeVisible();
    await expect(page.getByText(/of \d+ variants have a barcode\./)).toBeVisible();
    await page.goto('/labels');
    await expect(page.getByRole('heading', { name: 'Print labels' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Link mode' })).toHaveCount(0);
  });

  test('bulk generate: confirm, summary, no code-less variants left, then print the new labels', async ({ page }) => {
    await enterDemo(page);
    await clearCode(page, /Smart speaker/); await clearCode(page, /Wireless earbuds/);
    await page.goto('/barcodes');
    const bulk = page.getByRole('button', { name: /^Generate store codes for \d+ variants?$/ });
    await expect(bulk).toBeEnabled();
    await bulk.click();
    const dialog = page.getByRole('dialog', { name: /Generate store codes for/ });
    await expect(dialog).toContainText(/never changed/i);
    await dialog.getByRole('button', { name: 'Generate' }).click();
    await expect(dialog.getByText(/store codes? generated/i)).toBeVisible();
    await page.waitForTimeout(450); // dialog animation
    await axe(page, 'bulk summary');
    await dialog.getByRole('button', { name: /^Print labels for these \d+$/ }).click();
    await expect(page).toHaveURL(/\/labels$/);
    await expect(page.getByRole('button', { name: /^Print \d+ labels?$/ })).toBeEnabled();
    await page.goto('/barcodes');
    await expect(page.getByRole('button', { name: /^Generate store codes for/ })).toBeDisabled();
    await expect(page.getByText('Every variant already has a code.')).toBeVisible();
  });

  test('a single row can be generated and upgraded, and its label opens on /labels', async ({ page }) => {
    await enterDemo(page); await clearCode(page, /Smart speaker/);
    await page.goto('/barcodes');
    await page.getByRole('button', { name: /generate store code for smart speaker/i }).click();
    await expect(page.getByRole('list', { name: 'Variants' }).getByText(/^SF[0-9A-HJKMNP-TV-Z]{9}$/).first()).toBeVisible();
    await page.getByRole('button', { name: /print label for smart speaker/i }).click();
    await expect(page).toHaveURL(/\/labels$/);
    await expect(page.getByRole('spinbutton', { name: /Copies for Smart speaker/ })).toHaveValue('1');
  });

  test('register a code: an unknown code is linked and tallied, a known one shows its owner', async ({ page }) => {
    await enterDemo(page); await page.goto('/barcodes');
    await expect(page.getByText(/of \d+ variants have a barcode\./)).toBeVisible();
    await scan(page, UNKNOWN);
    const sheet = page.getByRole('dialog', { name: 'Code not in your catalog' });
    await sheet.getByRole('combobox', { name: /find a product/i }).fill('earbuds');
    await expect(sheet.getByRole('listbox', { name: 'Matching products' }).getByRole('option').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByText('1 linked this session')).toBeVisible();
    await scan(page, '8901000000028');
    await expect(page.getByText(/Smart speaker already has this code/i)).toBeVisible();
  });

  test('passes axe in light and dark with the DEMO banner visible', async ({ page }) => {
    await enterDemo(page); await page.goto('/barcodes');
    await expect(page.getByText(/of \d+ variants have a barcode\./)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
    await axe(page, 'barcodes light');
    await page.emulateMedia({ colorScheme: 'dark' }); await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText(/of \d+ variants have a barcode\./)).toBeVisible();
    await page.waitForTimeout(450); // theme colour transitions: axe samples mid-fade otherwise
    await axe(page, 'barcodes dark');
    await scan(page, UNKNOWN);
    await page.getByRole('dialog', { name: 'Code not in your catalog' }).waitFor();
    await page.waitForTimeout(450);
    await axe(page, 'link sheet over barcodes');
  });

  test('the coverage legend is keyboard operable and filters the list', async ({ page }) => {
    await enterDemo(page); await clearCode(page, /Smart speaker/);
    await page.goto('/barcodes');
    const chip = page.getByRole('button', { name: /have no code/i });
    await chip.focus(); await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('list', { name: 'Variants' }).getByRole('listitem')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  for (const [name, width, height] of [['phone', 390, 844], ['tablet', 768, 1024], ['desktop', 1366, 800]] as const) {
    test(`fits ${name} width without sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await enterDemo(page); await clearCode(page, /Smart speaker/);
      await page.goto('/barcodes');
      await expect(page.getByText(/of \d+ variants have a barcode\./)).toBeVisible();
      expect(await noHScroll(page)).toBe(true);
      const box = await page.getByRole('button', { name: /generate store code for smart speaker/i }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      if (process.env.SCREENSHOTS) for (const theme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' }); await page.waitForTimeout(450);
        await page.screenshot({ path: `../../docs/screenshots/barcodes-${name}-${theme}.png`, fullPage: true });
      }
    });
  }

  test('with reduced motion the progress still shows but nothing sweeps', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterDemo(page); await clearCode(page, /Smart speaker/);
    await page.goto('/barcodes');
    await page.getByRole('button', { name: /^Generate store codes for/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Generate' }).click();
    await expect(page.getByRole('dialog').getByText(/store codes? generated/i)).toBeVisible();
    await expect(page.locator('.sf-strip-sweep')).toHaveCount(0);
  });
});

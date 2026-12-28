import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { electronicsProfile } from '../src/api/demo/profiles/electronics';
import { toysProfile } from '../src/api/demo/profiles/toys';
import { createMockApi } from './fixtures/mock-api';
import { openShift, scan } from './helpers';

const SHOPS = [
  { slug: 'toys', name: 'Tinker Town Toys', orders: 214 },
  { slug: 'grocers', name: 'Green Basket Grocers', orders: 342 },
  { slug: 'pharmacy', name: 'CareWell Pharmacy', orders: 204 },
  { slug: 'electronics', name: 'Circuit City Electronics', orders: 136 },
] as const;

const ean13 = (first12: string) => first12 + String((10 - ([...first12].reduce((n, ch, i) => n + Number(ch) * (i % 2 === 0 ? 1 : 3), 0) % 10)) % 10);
/** Opens a shop and waits for the demo banner so later navigations cannot interrupt the sandbox starting. */
async function openDemo(page: Page, slug: string) {
  await page.goto(`/demo/${slug}`);
  await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
}
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** Orders default to the last 30 days; widen to the whole seeded history and read the footer count. */
async function seededOrderCount(page: Page) {
  await page.goto('/orders');
  await page.getByLabel('From', { exact: true }).fill(daysAgo(95));
  // Orders arrive 50 at a time; page to the end so the footer holds the whole count.
  const more = page.getByRole('button', { name: 'Load more' });
  const footer = page.getByText(/^\d+ orders? · /);
  await expect(footer.or(more).first()).toBeVisible();
  while (await more.isVisible()) { await more.click(); await page.waitForTimeout(150); }
  await expect(footer).toBeVisible();
  return Number((await footer.textContent())!.split(' ')[0]);
}

test.describe('demo picker', () => {
  test('lists the five shops, is keyboard reachable and passes axe', async ({ page }) => {
    await page.goto('/demo');
    for (const name of ['Tinker Town Toys', 'Green Basket Grocers', 'Orchid Square Mall', 'CareWell Pharmacy', 'Circuit City Electronics']) {
      await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(page.locator('ul[aria-label="Demo shops"] a[href^="/demo/"]')).toHaveCount(5);
    let focused = false;
    for (let i = 0; i < 12 && !focused; i++) { await page.keyboard.press('Tab'); focused = await page.evaluate(() => document.activeElement?.getAttribute('href')?.startsWith('/demo/') ?? false); }
    expect(focused).toBe(true);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });

  test('an unknown shop shows a friendly page, not a blank screen', async ({ page }) => {
    await page.goto('/demo/nope');
    await expect(page.getByRole('heading', { name: "That demo shop doesn't exist" })).toBeVisible();
    await page.getByRole('link', { name: 'See all demo shops' }).click();
    await expect(page).toHaveURL(/\/demo$/);
  });

  test('a signed-in merchant is asked to sign out and never gets a demo', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    await page.goto('/demo/toys');
    await expect(page.getByText('Sign out of your account to try the demo')).toBeVisible();
    await expect(page.getByText(/DEMO MODE/)).toHaveCount(0);
  });
});

test.describe('every shop opens as an unmistakable demo with its promised history', () => {
  for (const shop of SHOPS) {
    test(`${shop.name}: ${shop.orders} orders`, async ({ page }) => {
      await openDemo(page, shop.slug);
      await expect(page).toHaveTitle(/^\[DEMO\]/);
      expect(await seededOrderCount(page)).toBe(shop.orders);
    });
  }
  test('Orchid Square Mall: three stores, split payments in the history', async ({ page }) => {
    await openDemo(page, 'mall');
    const first = await seededOrderCount(page);
    expect(first).toBeGreaterThanOrEqual(80);
    expect(first).toBeLessThan(419);
    await expect(page.getByRole('row').filter({ hasText: /(Cash|Card|UPI)[A-Za-z ]*, (Cash|Card|UPI)/ }).first()).toBeVisible();
  });
});

test.describe('highlights work at the register', () => {
  test('toys: a bundle and gift wrapping in one sale, with a demo receipt', async ({ page }) => {
    await openDemo(page, 'toys');
    await openShift(page);
    await scan(page, 'BND-PARTY');
    await scan(page, 'SVC-WRAP');
    await expect(page.getByTestId('cart-line')).toHaveCount(2);
    await expect(page.getByTestId('cart-line').first()).toContainText(/Birthday party kit|Gift wrapping/);
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByTestId('receipt').getByText('DEMO — NOT A REAL SALE')).toBeVisible();
  });

  test('grocers: a scale label adds produce with its weight', async ({ page }) => {
    await openDemo(page, 'grocers');
    await openShift(page);
    await scan(page, ean13('20' + '10001' + '00750'));
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await expect(page.getByTestId('cart-line')).toContainText('Tomato');
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByTestId('receipt').getByText('DEMO — NOT A REAL SALE')).toBeVisible();
    await expect(page.getByTestId('receipt')).toContainText('₹30.00');
  });

  test('toys: a product barcode is never ambiguous', async ({ page }) => {
    const kite = toysProfile.build(new Date()).products.find((p) => p.name === 'Kite')!.variants[0]!;
    await openDemo(page, 'toys');
    await openShift(page);
    await scan(page, kite.barcode!);
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await expect(page.getByTestId('cart-line')).toContainText('Kite');
    await expect(page.getByText(/Ambiguous barcode/)).toHaveCount(0);
  });

  test('pharmacy: the batch register shows the quarantined expired lot', async ({ page }) => {
    await openDemo(page, 'pharmacy');
    await page.goto('/inventory');
    await page.getByRole('tab', { name: 'Product tracking' }).click();
    await page.getByRole('tab', { name: 'Batches & expiry' }).click();
    await expect(page.getByRole('table', { name: 'Batch and expiry register' })).toBeVisible();
    await expect(page.getByText('quarantined', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Expired / next 30 days')).toBeVisible();
  });

  test('electronics: scanning an in-stock IMEI adds that exact unit', async ({ page }) => {
    const seed = electronicsProfile.build(new Date());
    const unit = seed.serialItems.find((s) => s.kind === 'imei' && s.status === 'in_stock')!;
    const product = seed.products.find((p) => p.variants.some((v) => v.id === unit.variantId))!;
    await openDemo(page, 'electronics');
    await openShift(page);
    await scan(page, unit.identifier);
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await expect(page.getByTestId('cart-line')).toContainText(product.name);
  });
});

test.describe('switching and resetting', () => {
  test('opening another shop leaves nothing of the first one behind', async ({ page }) => {
    await openDemo(page, 'toys');
    await openShift(page);
    await expect(page.getByRole('button', { name: /Teddy bear/ }).first()).toBeVisible();
    await openDemo(page, 'grocers');
    await openShift(page);
    await expect(page.getByRole('button', { name: /Tomato/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Teddy bear/ })).toHaveCount(0);
  });

  test('reset brings a shop back to its seeded orders after a sale', async ({ page }) => {
    await openDemo(page, 'toys');
    await openShift(page);
    await scan(page, 'SVC-WRAP');
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByTestId('receipt')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await seededOrderCount(page)).toBe(215);
    await page.getByRole('button', { name: 'Try this' }).click();
    await page.getByRole('button', { name: 'Reset demo shop' }).click();
    await expect(page.getByText('Demo shop reset')).toBeVisible();
    expect(await seededOrderCount(page)).toBe(214);
  });

  test('reset empties a cart left behind and lands back on the register', async ({ page }) => {
    await openDemo(page, 'toys');
    await openShift(page);
    await scan(page, 'SVC-WRAP');
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await page.getByRole('button', { name: 'Try this' }).click();
    await page.getByRole('button', { name: 'Reset demo shop' }).click();
    await expect(page.getByText('Demo shop reset')).toBeVisible();
    await openShift(page);
    await expect(page.getByTestId('cart-line')).toHaveCount(0);
  });

  test('switch demo shop lands on the picker, not the sign-in page', async ({ page }) => {
    await openDemo(page, 'toys');
    await page.getByRole('button', { name: 'Try this' }).click();
    await page.getByRole('button', { name: 'Switch demo shop' }).click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByRole('heading', { name: 'Try a demo shop' })).toBeVisible();
    await expect(page.locator('ul[aria-label="Demo shops"] a[href^="/demo/"]')).toHaveCount(5);
  });
});

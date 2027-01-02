import { expect, test, type Page } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

async function fitsScreen(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

test.describe('Narrow phone', () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true, reducedMotion: 'reduce', colorScheme: 'dark' });

  test('touch sales leave room for the catalog and distinguish variants in compact mode', async ({ page }) => {
    await enterDemo(page);
    await openShift(page);
    const categories = page.getByRole('group', { name: 'Categories' });
    await expect(categories).toBeVisible();
    expect(await categories.evaluate(el => el.clientHeight)).toBeLessThanOrEqual(56);
    const tools = page.getByRole('button', { name: 'Tools', exact: true });
    const scanner = page.getByRole('button', { name: 'Focus scanner' });
    await tools.tap();
    await expect(scanner).toBeVisible();
    await tools.tap();
    await expect(scanner).toBeHidden();

    await page.locator('.product-card:enabled').first().tap();
    await expect(page.getByRole('searchbox', { name: /Search products/ })).not.toBeFocused();
    await expect(page.getByTestId('view-cart')).toContainText('1');
    await page.getByRole('button', { name: 'Compact product layout' }).tap();
    const variants = page.locator('.product-row-btn').filter({ hasText: 'Phone case' }).locator('.compact-variant');
    await expect(variants).toHaveCount(2);
    await expect(variants.first()).toHaveCSS('position', 'static');
    expect(new Set(await variants.allTextContents()).size).toBe(2);
    await fitsScreen(page);
  });

  test('drawer restores focus, product cards keep sorting and page artwork respects reduced motion', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Open navigation' });
    await menu.tap();
    await expect(page.getByRole('button', { name: 'Close navigation' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await menu.tap();
    await page.getByRole('link', { name: 'Products', exact: true }).tap();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.head-scene .counter-art')).toHaveCSS('animation-name', 'none');
    const label = page.locator('.sf-cell-label[data-label="Category"]').first();
    await expect(label).toHaveCSS('display', 'block');
    expect(await label.evaluate(el => getComputedStyle(el, '::before').content)).toContain('Category');
    const product = page.getByRole('columnheader', { name: 'Product', exact: true });
    const previous = await product.getAttribute('aria-sort');
    await product.getByRole('button').tap();
    await expect(product).toHaveAttribute('aria-sort', previous === 'ascending' ? 'descending' : 'ascending');
    await fitsScreen(page);
    await page.goto('/orders');
    const date = page.locator('input[type=date]').first();
    await expect(date).toBeVisible();
    expect(await date.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(48);
    await fitsScreen(page);
  });
});

test('the shop picker has five distinct illustrations and the sample register labels category art', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await page.goto('/demo');
  const shops = page.locator('.demo-shop-art');
  await expect(shops).toHaveCount(5);
  const positions = await shops.evaluateAll(els => els.map(el => getComputedStyle(el).backgroundPosition));
  expect(new Set(positions).size).toBe(5);
  await expect(page.locator('.head-orbit')).toHaveCSS('animation-name', 'sf-orbit');
  await page.getByRole('link', { name: 'Tinker Town Toys', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
  await expect(page.locator('link[rel="preload"][as="image"][href="/artwork/categories-v1.webp"]')).toHaveCount(1);
  await openShift(page);
  const card = page.locator('.product-card').filter({ hasText: 'Brick builder' }).first();
  await expect(card.locator('.category-symbol')).toBeVisible();
  await expect.poll(() => card.locator('.category-symbol img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(card.locator('.category-caption')).toHaveText('Building sets');
  await fitsScreen(page);
});

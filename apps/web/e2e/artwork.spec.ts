import { expect, test } from '@playwright/test';
import { enterDemo, openShift } from './helpers';
import { createMockApi } from './fixtures/mock-api';

for (const width of [390, 768, 1366]) {
  test(`branded entry fits ${width}px and loads its artwork`, async ({ page }) => {
    await createMockApi().install(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/signin');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore the demo' })).toBeVisible();
    await expect.poll(() => page.locator('.auth-artwork').evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SCREENSHOTS) await page.screenshot({ path: `../../docs/screenshots/signin-${width}.png`, fullPage: true });
  });
}
test('demo packshots load and product controls remain named', async ({ page }) => {
  await enterDemo(page); await openShift(page);
  const earbuds = page.getByRole('button', { name: /Wireless earbuds/ });
  await expect(earbuds.locator('.product-art-demo')).toBeVisible();
  expect((await page.request.get('/artwork/catalog-v1.webp')).ok()).toBe(true);
  await earbuds.click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await page.goto('/products');
  await expect(page.locator('.product-art-compact').first()).toBeVisible();
});

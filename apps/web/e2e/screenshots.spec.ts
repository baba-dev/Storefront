import { test } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

/** Opt-in: `pnpm --filter @storefront/web e2e:screenshots`. Writes docs/screenshots/*.png */
test.skip(!process.env.SCREENSHOTS, 'set SCREENSHOTS=1 to capture');
const OUT = '../../docs/screenshots';
const sizes = [{ n: 'phone', w: 390, h: 844 }, { n: 'tablet', w: 1024, h: 768 }, { n: 'desktop', w: 1366, h: 800 }];
for (const theme of ['light', 'dark'] as const) {
  for (const sz of sizes) {
    test(`register ${sz.n} ${theme}`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: sz.w, height: sz.h }, colorScheme: theme, deviceScaleFactor: 1, hasTouch: sz.w < 1100 });
      const page = await ctx.newPage();
      await page.goto('/signin');
      await page.locator('.auth-artwork').waitFor({ state: 'visible' });
      await page.screenshot({ path: `${OUT}/signin-${sz.n}-${theme}.png`, animations: 'disabled', fullPage: true });
      await enterDemo(page); await openShift(page);
      await page.getByRole('button', { name: /Wireless earbuds/ }).click();
      await page.getByRole('button', { name: /Ceramic mug/ }).click();
      await page.locator('.pos-scroll').evaluate((el) => { el.scrollTop = 0; });
      await page.screenshot({ path: `${OUT}/register-${sz.n}-${theme}.png`, animations: 'disabled' });
      await page.getByRole('button', { name: 'Compact product layout' }).click();
      await page.screenshot({ path: `${OUT}/register-compact-${sz.n}-${theme}.png`, animations: 'disabled' });
      if (sz.w > 800) {
        await page.getByTestId('pay').click();
        await page.getByRole('dialog', { name: 'Take payment' }).waitFor({ state: 'visible' });
        await page.screenshot({ path: `${OUT}/payment-${sz.n}-${theme}.png`, animations: 'disabled' });
        await page.keyboard.press('Escape');
      }
      if (sz.w >= 1024) {
        for (const [path, name] of [['/', 'overview'], ['/products', 'products'], ['/orders', 'orders'], ['/inventory', 'inventory']] as const) { await page.goto(path); await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/${name}-${sz.n}-${theme}.png` }); }
      }
      await ctx.close();
    });
  }
}

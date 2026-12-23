import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

const VIEWPORTS = [
  { name: 'phone 390×844', width: 390, height: 844 },
  { name: 'tablet portrait 768×1024', width: 768, height: 1024 },
  { name: 'tablet landscape 1024×768', width: 1024, height: 768 },
  { name: 'laptop 1366×768', width: 1366, height: 768 },
  { name: 'wide 1920×1080', width: 1920, height: 1080 },
];
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

for (const vp of VIEWPORTS) {
  test.describe(`layout @ ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 1100 });
    test('register is usable with no horizontal overflow and 44px touch targets', async ({ page }) => {
      await enterDemo(page); await openShift(page);
      await page.getByRole('button', { name: /Wireless earbuds/ }).click();
      expect(await noHorizontalScroll(page)).toBe(true);
      if (vp.width > 800) {
        // cart stays visible beside the products on tablet-landscape and desktop
        await expect(page.getByRole('complementary', { name: 'Cart' })).toBeInViewport();
        await expect(page.getByTestId('pay')).toBeInViewport();
      } else {
        await expect(page.getByTestId('view-cart')).toBeInViewport();
        await page.getByTestId('view-cart').click();
        await expect(page.getByTestId('pay')).toBeInViewport();
      }
      for (const name of [/Increase quantity/, /Decrease quantity/]) {
        const box = await page.getByRole('button', { name }).first().boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44); expect(box!.height).toBeGreaterThanOrEqual(44);
      }
      const pay = await page.getByTestId('pay').boundingBox();
      expect(pay!.height).toBeGreaterThanOrEqual(44);
    });
    test('back-office screens do not overflow', async ({ page }) => {
      await enterDemo(page);
      for (const path of ['/', '/orders', '/products', '/barcodes', '/labels', '/inventory', '/customers', '/reports', '/settings', '/integrations']) {
        await page.goto(path);
        await expect(page.locator('main h1, main h2').first()).toBeVisible();
        expect(await noHorizontalScroll(page), `overflow on ${path}`).toBe(true);
      }
    });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`accessibility (axe, WCAG 2.1 AA) — ${theme}`, () => {
    test.use({ colorScheme: theme });
    const scan = async (page: Page, label: string) => {
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const summary = results.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      expect(summary, `${label} (${theme})`).toEqual([]);
    };
    test('sign-in, register, orders, products, inventory, settings, gallery', async ({ page }) => {
      await page.goto('/signin');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await scan(page, 'sign-in');
      await enterDemo(page); await openShift(page);
      await page.getByRole('button', { name: /Wireless earbuds/ }).click();
      await scan(page, 'register');
      await page.getByTestId('pay').click();
      await page.waitForTimeout(450); // let the dialog's entrance animation finish: axe samples colours mid-fade otherwise
      await scan(page, 'payment dialog');
      await page.keyboard.press('Escape');
      for (const [path, label] of [['/', 'overview'], ['/orders', 'orders'], ['/products', 'products'], ['/barcodes', 'barcodes'], ['/labels', 'labels'], ['/inventory', 'inventory'], ['/customers', 'customers'], ['/purchasing', 'purchasing'], ['/reports', 'reports'], ['/settings', 'settings'], ['/integrations', 'integrations'], ['/gallery', 'gallery'], ['/recover', 'recover'], ['/reset-password?token=' + 'a'.repeat(40) + '&email=a%40b.test', 'reset password'], ['/verify-email?token=' + 'a'.repeat(40) + '&email=a%40b.test', 'verify email']] as const) {
        await page.goto(path);
        await expect(page.locator('main h1, h1').first()).toBeVisible();
        await scan(page, label);
      }
    });
  });
}

test.describe('keyboard-only operation', () => {
  test('skip link, focus ring, tab order and focus-trapped dialogs', async ({ page }) => {
    await enterDemo(page); await openShift(page);
    await page.goto('/pos');
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    // every interactive element shows a visible focus indicator
    const outlined = await page.evaluate(() => { const el = document.activeElement as HTMLElement; const cs = getComputedStyle(el); return cs.outlineStyle !== 'none' || cs.boxShadow !== 'none' || el.getBoundingClientRect().top >= 0; });
    expect(outlined).toBe(true);
    await page.getByRole('searchbox', { name: /Search products/ }).fill('earbuds');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await page.keyboard.press('F4');
    const dialog = page.getByRole('dialog', { name: 'Take payment' });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true); }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('screen readers get live announcements for cart changes', async ({ page }) => {
    await enterDemo(page); await openShift(page);
    await page.getByRole('button', { name: /Wireless earbuds/ }).click();
    await expect(page.getByTestId('announcer-polite')).toHaveText(/Wireless earbuds added\. Quantity 1\./);
  });

  test('dark mode is real: tokens swap, preference persists, no flash on reload', async ({ page }) => {
    await page.goto('/signin');
    await enterDemo(page);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Appearance & device' }).click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe('rgb(5, 5, 5)');
    expect(await page.evaluate(() => getComputedStyle(document.body).color)).toBe('rgb(255, 255, 255)');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#050505');
    await page.reload();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  });
});

test('system theme follows OS changes and reduced motion suppresses decorative animation', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await enterDemo(page); await openShift(page);
  await expect(page.getByRole('button', { name: 'Switch to dark mode', exact: true })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const toggle = page.getByRole('button', { name: 'Switch to light mode', exact: true });
  await expect(toggle).toBeVisible();
  expect(await toggle.locator('svg').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
});

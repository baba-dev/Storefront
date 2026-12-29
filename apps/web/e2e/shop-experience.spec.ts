import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Test machines have no graphics card, so let the scene use software rendering. */
const allowSoftware = (page: Page) => page.addInitScript(() => { window.__shopHeroAllowSoftware = true; });
test.use({ launchOptions: async ({ launchOptions }, use) => use({ ...launchOptions, args: [...(launchOptions.args ?? []), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }) });
const hero = (page: Page) => page.locator('.shop-hero');

test.describe('animated shopfront', () => {
  test('moves, and holds still when paused', async ({ page }) => {
    await allowSoftware(page);
    await page.goto('/shop/demo/toys');
    await expect(hero(page)).toHaveAttribute('data-hero', 'webgl');
    await page.waitForTimeout(900); // the cross-fade
    const canvas = page.locator('.shop-hero-canvas');
    const moving = await canvas.screenshot();
    await expect.poll(async () => (await canvas.screenshot()).equals(moving)).toBe(false);
    await page.getByRole('button', { name: 'Pause animation' }).click();
    const held = await canvas.screenshot();
    await page.waitForTimeout(500);
    expect((await canvas.screenshot()).equals(held)).toBe(true);
    await expect(page.getByRole('button', { name: 'Play animation' })).toBeVisible();
  });

  test('returns to the still picture when the graphics context is lost', async ({ page }) => {
    await allowSoftware(page);
    await page.goto('/shop/demo/toys');
    await expect(hero(page)).toHaveAttribute('data-hero', 'webgl');
    await page.locator('.shop-hero-canvas').evaluate((c: HTMLCanvasElement) => c.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext());
    await expect(hero(page)).toHaveAttribute('data-hero', 'still');
    await expect(page.locator('.shop-hero-still')).toHaveCSS('opacity', '1');
    await expect(page.getByRole('button', { name: /animation/ })).toHaveCount(0);
  });

  test('never downloads the scene for shoppers who asked for less motion', async ({ page }) => {
    const scene: string[] = [];
    page.on('request', (r) => { if (/hero-scene|shopfront-map/.test(r.url())) scene.push(r.url()); });
    await allowSoftware(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/shop/demo/toys', { waitUntil: 'networkidle' });
    await page.waitForTimeout(2200); // longer than the idle deadline
    await expect(hero(page)).toHaveAttribute('data-hero', 'still');
    expect(scene).toEqual([]);
  });
});

test('a very long headline wraps on the smallest phone, clear of the picture', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/api/v1/shop/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith('/config')
      ? { name: 'B'.repeat(60), currency: 'INR', deliveryFeeMinor: 0, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, heroTitle: 'W'.repeat(80), heroTagline: 'x'.repeat(160), contactText: '', policyText: '' }
      : [];
    return route.fulfill({ json: { data, page: { cursor: null } } });
  });
  await page.goto('/shop');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const words = (await page.locator('.shop-hero-words').boundingBox())!, picture = (await page.locator('.shop-hero-stage').boundingBox())!;
  expect(words.y + words.height).toBeLessThanOrEqual(picture.y);
  expect(words.x + words.width).toBeLessThanOrEqual(320);
});

test.describe('filters', () => {
  const noSeriousIssues = async (page: Page) => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  };

  test('narrow the products beside the results, and survive a reload', async ({ page }) => {
    await page.goto('/shop/demo/toys/products');
    await expect(page.getByRole('status', { name: 'Results' })).toHaveText('12 products');
    await page.getByRole('radio', { name: /Soft toys/ }).check();
    await page.getByRole('textbox', { name: 'Highest price' }).fill('700');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status', { name: 'Results' })).toHaveText('3 products');
    await page.reload();
    await expect(page.getByRole('radio', { name: /Soft toys/ })).toBeChecked();
    await expect(page.getByRole('textbox', { name: 'Highest price' })).toHaveValue('700');
    await expect(page.getByRole('link', { name: 'Giant teddy (90 cm)' })).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('status', { name: 'Results' })).toHaveText('4 products');
  });

  test('keep every choice when the shopper is faster than the page', async ({ page }) => {
    await page.goto('/shop/demo/toys/products');
    const stock = page.getByRole('checkbox', { name: /In stock only/ });
    await expect(page.getByRole('status', { name: 'Results' })).toHaveText('12 products');
    const ticked = await stock.evaluate(async (box: HTMLInputElement) => {
      box.click();
      await Promise.resolve(); // React has handled the click, but the address has not caught up yet.
      const now = box.checked;
      box.closest('.shop-filters')!.querySelectorAll<HTMLInputElement>('input[type=radio]')[2]!.click();
      return now;
    });
    expect(ticked).toBe(true);
    await expect(page.getByRole('radio', { name: /Soft toys/ })).toBeChecked();
    await expect(stock).toBeChecked();
    await expect(page).toHaveURL(/category=.*inStock=1/);
  });

  test('open from a button on a phone and work from the keyboard alone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/shop/demo/toys/products');
    const open = page.getByRole('button', { name: 'Filters' });
    await open.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Filters' });
    await sheet.getByRole('checkbox', { name: /In stock only/ }).focus();
    await page.keyboard.press('Space');
    await expect(sheet.getByRole('button', { name: 'Show 10 products' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Filters 1 on' })).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`are accessible in ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/shop/demo/toys/products?inStock=1&maxPrice=100000');
      await expect(page.getByRole('status', { name: 'Results' })).toHaveText(/products/);
      await noSeriousIssues(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: /^Filters/ }).click();
      await noSeriousIssues(page);
    });
  }
});

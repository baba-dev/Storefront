import { expect, test, type Page } from '@playwright/test';

/** Test machines have no graphics card, so let the scene use software rendering. */
const allowSoftware = (page: Page) => page.addInitScript(() => { window.__shopHeroAllowSoftware = true; });
test.use({ launchOptions: async ({ launchOptions }, use) => use({ ...launchOptions, args: [...(launchOptions.args ?? []), '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }) });
const hero = (page: Page) => page.locator('.shop-hero');

test.describe('animated shopfront', () => {
  test('moves, and holds still when paused', async ({ page }) => {
    await allowSoftware(page);
    await page.goto('/shop/demo');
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
    await page.goto('/shop/demo');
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
    await page.goto('/shop/demo', { waitUntil: 'networkidle' });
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

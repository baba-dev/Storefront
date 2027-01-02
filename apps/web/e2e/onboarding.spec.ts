import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createMockApi } from './fixtures/mock-api';

const signIn = async (page: Page) => {
  await page.goto('/signin');
  await page.getByLabel('Email').fill('owner@example.test');
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
};
const bodyOf = (api: ReturnType<typeof createMockApi>, method: string, path: string) =>
  api.state.requests.filter((r) => r.method === method && r.path === path).at(-1)?.body as Record<string, unknown> | undefined;
const whereLinks = (page: Page) => page.getByTestId('where-to-change').getByRole('link');
const SHOTS = '../../docs/screenshots';

test.describe('guided onboarding (live mode, API mocked at the network edge)', () => {
  test('a new owner is guided through every step, with real saves and "where to change it" links', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
    await signIn(page);

    // 1 · Business — lands here instead of the bare dashboard
    await expect(page).toHaveURL(/\/setup/);
    await expect(page.getByRole('heading', { name: "Let's make it yours" })).toBeVisible();
    await expect(page.getByLabel(/Currency/)).toBeDisabled();
    await expect(page.getByText('Fixed after registration.')).toBeVisible();
    await expect(whereLinks(page)).toHaveText(['Settings → Business', 'Settings → Stores & registers']);
    await page.getByLabel(/Store name/).fill('Baba Builds Dubai');
    await page.getByRole('button', { name: 'Continue' }).click();

    // 2 · Tax — fractional percent becomes basis points; the link opens the Tax tab
    await expect(page.getByRole('heading', { name: 'Tax and rounding' })).toBeVisible(); // only advances after the save succeeded
    expect(bodyOf(api, 'PATCH', `/stores/${api.state.stores[0]!.id}`)).toEqual({ name: 'Baba Builds Dubai' });
    await expect(whereLinks(page).first()).toHaveAttribute('href', '/settings?tab=tax');
    await page.getByLabel(/Default tax rate/).fill('18.5');
    await page.getByRole('button', { name: 'Continue' }).click();

    // 3 · Products — add one by hand
    await expect(page.getByRole('heading', { name: 'What do you sell?' })).toBeVisible();
    expect(bodyOf(api, 'PATCH', '/organization')).toMatchObject({ defaultTaxRateBps: 1850 });
    await expect(whereLinks(page)).toHaveText(['Products']);
    await page.getByLabel(/Product name/).fill('Mug');
    await page.getByLabel(/^Price/).fill('8.50');
    await page.getByRole('button', { name: 'Add product' }).click();
    await expect(page.getByText(/Added Mug/)).toBeVisible();
    expect(bodyOf(api, 'POST', '/products')).toMatchObject({ name: 'Mug', priceMinor: 850, currency: 'USD' });
    await page.getByRole('button', { name: 'Continue' }).click();

    // 4 · Register — opening cash is counted into minor units
    await expect(page.getByRole('heading', { name: 'Open your register' })).toBeVisible();
    await expect(whereLinks(page)).toHaveText(['Settings → Stores & registers']);
    await page.getByLabel(/Opening cash/).fill('3000');
    await page.getByRole('button', { name: 'Open register' }).click();

    // 5 · Ready, then the optional receipts step
    await expect(page.getByRole('heading', { name: "You're ready to sell" })).toBeVisible();
    expect(bodyOf(api, 'POST', '/register-sessions/open')).toMatchObject({ openingCashMinor: 300000 });
    await page.getByRole('button', { name: /Polish your receipts/ }).click();
    await expect(page.getByRole('heading', { name: 'Make your receipts yours' })).toBeVisible();
    await expect(whereLinks(page).first()).toHaveAttribute('href', '/settings?tab=receipt');
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  });

  test('the Tax "change it later" link opens Settings on the Tax tab', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
    await signIn(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('link', { name: 'Settings → Tax & rounding' }).click();
    await expect(page).toHaveURL(/\/settings\?tab=tax/);
    await expect(page.getByRole('tab', { name: /Tax/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('a returning owner who already has products is never sent into setup', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await signIn(page);
    await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    await page.goto('/');
    await expect(page).not.toHaveURL(/\/setup/);
  });

  test('skipping setup lands on the dashboard with a dismissible Getting started checklist', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
    await signIn(page);
    await page.getByRole('button', { name: 'Skip setup' }).click();
    await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Add your products/ })).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss getting started' }).click();
    await expect(page.getByRole('link', { name: /Add your products/ })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('link', { name: /Add your products/ })).toHaveCount(0);
  });

  test('keyboard only: the Business step completes with Tab and Enter', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
    await signIn(page);
    await expect(page.getByRole('heading', { name: "Let's make it yours" })).toBeVisible();
    await page.getByLabel(/Business name/).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Tax and rounding' })).toBeVisible();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe finds no violations on any step in ${scheme} mode`, async ({ browser }) => {
      // reduced motion: axe must not sample contrast mid-way through the entrance fade
      const ctx = await browser.newContext({ colorScheme: scheme, reducedMotion: 'reduce', viewport: { width: 1366, height: 800 } });
      const page = await ctx.newPage();
      const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
      await signIn(page);
      const scan = async (name: string) => {
        await expect(page.getByRole('heading', { name })).toBeVisible();
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`), name).toEqual([]);
        if (process.env.SCREENSHOTS) await page.screenshot({ path: `${SHOTS}/onboarding-${name.replace(/\W+/g, '-').toLowerCase()}-${scheme}.png`, animations: 'disabled' });
      };
      await scan("Let's make it yours"); await page.getByRole('button', { name: 'Continue' }).click();
      await scan('Tax and rounding'); await page.getByRole('button', { name: 'Continue' }).click();
      await scan('What do you sell?'); await page.getByRole('button', { name: 'Skip for now' }).click();
      await scan('Open your register'); await page.getByRole('button', { name: 'Open register' }).click();
      await scan("You're ready to sell");
      await ctx.close();
    });
  }

  test('phone: no horizontal overflow, 44px targets, reduced motion disables the entrance animation', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const api = createMockApi({ hasOrg: true, noProducts: true }); await api.install(page);
    await signIn(page);
    await expect(page.getByRole('heading', { name: "Let's make it yours" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    const box = await page.getByRole('button', { name: 'Continue' }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(await page.locator('.ob-card').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    if (process.env.SCREENSHOTS) await page.screenshot({ path: `${SHOTS}/onboarding-business-phone.png`, animations: 'disabled' });
    await ctx.close();
  });
});

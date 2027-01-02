import { expect, test, type Page } from '@playwright/test';

/**
 * Every demo outlet has its own public shop, and an order placed there shows up in that outlet's merchant demo, where it can be confirmed
 * (creating a demo sale) or cancelled. The whole loop, for all five outlets, must never touch /api/.
 */
const OUTLETS = [
  { slug: 'toys', name: 'Tinker Town Toys' },
  { slug: 'grocers', name: 'Green Basket Grocers' },
  { slug: 'mall', name: 'Orchid Square Mall' },
  { slug: 'pharmacy', name: 'CareWell Pharmacy' },
  { slug: 'electronics', name: 'Circuit City Electronics' },
] as const;

/** Records every request to the real API; the list must stay empty. */
function watchApi(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`); });
  return calls;
}

/** Adds the first product on offer, checks out with made-up details and returns the demo order code and its status page URL. */
async function placeShopOrder(page: Page, slug: string): Promise<{ code: string; url: string }> {
  await page.goto(`/shop/demo/${slug}`);
  await page.getByRole('link', { name: 'Shop all products' }).click();
  // Some products (serial-tracked, bundles, weighed items) are "Available in store" only: take the first one that can be added to the cart.
  await expect(page.locator('main a[href*="/p/"]').first()).toBeVisible();
  const hrefs = [...new Set(await page.locator('main a[href*="/p/"]').evaluateAll((a) => a.map((x) => x.getAttribute('href')!)))];
  const main = page.getByRole('main');
  let added = false;
  for (const href of hrefs.slice(0, 12)) {
    await page.goto(href);
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
    const add = main.getByRole('button', { name: /Add to cart/ });
    if (await add.count() && await add.isEnabled()) { await add.click(); added = true; break; }
  }
  expect(added, `a product that can be ordered online in the ${slug} demo shop`).toBe(true);
  await page.getByRole('link', { name: /^Cart/ }).click();
  await page.getByRole('link', { name: 'Checkout' }).first().click();
  await page.getByLabel('Full name').fill('Demo Shopper');
  await page.getByLabel('Phone number').fill('9876543210');
  await page.getByLabel('Address line 1').fill('1 Test Lane');
  await page.getByLabel('City or town').fill('Mumbai');
  await page.getByLabel('Pincode').fill('400001');
  await page.getByRole('button', { name: 'Place demo order' }).click();
  await expect(page.getByRole('heading', { name: 'Demo order received' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/shop/demo/${slug}/order/DEMO-`));
  const url = page.url();
  return { code: decodeURIComponent(new URL(url).pathname.split('/').pop()!.split('?')[0]!), url };
}

/** Opens the owner's side of the outlet straight on Online orders. */
async function openOnlineOrders(page: Page, slug: string) {
  await page.goto(`/demo/${slug}?next=/online-orders`);
  await expect(page.getByRole('heading', { level: 1, name: 'Online orders' })).toBeVisible();
}

for (const { slug, name } of OUTLETS) {
  test.describe(`demo shop: ${name}`, () => {
    test('an order placed in the shop is confirmed, then another is cancelled, then a reset forgets them, with no api calls', async ({ page, context }) => {
      const apiCalls = watchApi(page);

      // 1. The shop carries the outlet's name and the demo banner, and takes an order.
      await page.goto(`/shop/demo/${slug}`);
      const banner = page.getByRole('region', { name: 'Demo shop notice' });
      await expect(banner).toContainText('DEMO SHOP: orders are not real');
      await expect(page.getByRole('main')).toContainText(name);
      const first = await placeShopOrder(page, slug);

      // 2. The owner of that outlet sees it as New, opens it and confirms payment by UPI: it becomes a sale.
      await openOnlineOrders(page, slug);
      const row = page.getByRole('row', { name: new RegExp(first.code) });
      await expect(row).toBeVisible();
      await expect(row).toContainText('New');
      await row.getByRole('link', { name: first.code }).click();
      await page.getByRole('button', { name: 'Confirm payment' }).click();
      await page.getByRole('radio', { name: /UPI/ }).check();
      await page.getByRole('dialog').getByRole('button', { name: 'Confirm payment' }).click();
      const saleLink = page.getByRole('link', { name: 'View the sale for this order' });
      await expect(saleLink).toBeVisible();
      const saleHref = await saleLink.getAttribute('href');

      // 3. The sale is in Sales & orders, and the shopper's order page (a second tab) now says it is confirmed.
      await saleLink.click();
      await expect(page).toHaveURL(new RegExp(`${saleHref}$`));
      await expect(page.getByRole('main')).toContainText('Online order');
      const shopper = await context.newPage();
      const shopperCalls = watchApi(shopper);
      await shopper.goto(first.url);
      await expect(shopper.getByRole('heading', { name: 'Demo order confirmed' })).toBeVisible();
      await expect(shopper.getByRole('region', { name: 'Demo shop notice' })).toBeVisible();

      // 4. A second order, cancelled by the owner with a reason, shows as cancelled to the shopper.
      const second = await placeShopOrder(shopper, slug);
      await openOnlineOrders(page, slug);
      await page.getByRole('row', { name: new RegExp(second.code) }).getByRole('link', { name: second.code }).click();
      await page.getByRole('button', { name: 'Cancel order' }).click();
      await page.getByRole('dialog').getByLabel('Reason').fill('Out of stock in the demo');
      await page.getByRole('dialog').getByRole('button', { name: /^Cancel order$/ }).click();
      await expect(page.getByText('Cancelled').first()).toBeVisible();
      await shopper.reload();
      await expect(shopper.getByRole('heading', { name: 'Order cancelled' })).toBeVisible();

      // 5. Resetting the demo empties Online orders, and the shopper's page no longer finds the order.
      await page.goto('/settings');
      await page.getByRole('tab', { name: 'Demo tools' }).click();
      await page.getByRole('button', { name: 'Reset demo data' }).click();
      await page.waitForURL(/\/pos$/);
      await page.goto('/online-orders');
      await expect(page.getByRole('heading', { level: 1, name: 'Online orders' })).toBeVisible();
      await expect(page.getByRole('row', { name: new RegExp(first.code) })).toHaveCount(0);
      await expect(page.getByRole('row', { name: new RegExp(second.code) })).toHaveCount(0);
      await shopper.reload();
      await expect(shopper.getByRole('heading', { name: 'We couldn’t find this order' })).toBeVisible();
      await expect(shopper.getByRole('region', { name: 'Demo shop notice' })).toBeVisible();

      // The shop never calls the API. The owner's side makes exactly one: the register app asks whether a real session exists when it first
      // loads /demo/<slug>, so that a signed-in merchant is told to sign out instead of being dropped into a demo. Nothing else, ever.
      expect(shopperCalls).toEqual([]);
      expect(apiCalls).toEqual(['GET /api/v1/auth/me']);
    });
  });
}

test.describe('demo shop routing and layout', () => {
  test('/shop/demo and /shop/demo/ go to the toys shop; an unknown outlet shows the demo not-found page with the banner', async ({ page }) => {
    const apiCalls = watchApi(page);
    await page.goto('/shop/demo');
    await expect(page).toHaveURL(/\/shop\/demo\/toys$/);
    await page.goto('/shop/demo/');
    await expect(page).toHaveURL(/\/shop\/demo\/toys$/);
    await page.goto('/shop/demo/nope');
    await expect(page.getByRole('heading', { name: 'That demo shop doesn’t exist' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Demo shop notice' })).toBeVisible();
    expect(apiCalls).toEqual([]);
  });

  test('an unsafe ?next= is ignored and lands on the register', async ({ page }) => {
    await page.goto(`/demo/toys?next=${encodeURIComponent('//evil.example')}`);
    await expect(page).toHaveURL(/\/pos$/);
  });

  test('the classic demo has no shop: no Online orders in its nav, and the page says why', async ({ page }) => {
    await page.goto('/demo/classic');
    await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Online orders/ })).toHaveCount(0);
    await page.goto('/online-orders');
    await expect(page.getByText('Not available in the demo yet')).toBeVisible();
  });

  test.describe('at 390 px wide', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

    test('neither the shop nor Online orders scrolls sideways', async ({ page }) => {
      const { code } = await placeShopOrder(page, 'toys');
      expect(await noSideways(page)).toBe(true);
      await page.goto('/shop/demo/toys/cart');
      expect(await noSideways(page)).toBe(true);
      await openOnlineOrders(page, 'toys');
      await expect(page.getByText(code).first()).toBeVisible();
      expect(await noSideways(page)).toBe(true);
    });
  });
});

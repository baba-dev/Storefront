import { expect, test } from '@playwright/test';

/** The public demo shop: reached from the demo picker, unmistakably labelled, and entirely free of /api/ calls. The full shop-to-merchant loop for every outlet is in demo-shops.spec.ts. */
test.describe('demo shop', () => {
  test('browse, cart, checkout and a demo order with the banner everywhere and no api calls', async ({ page }) => {
    await page.goto('/demo');
    // Everything the merchant app asked for before entering the shop is irrelevant; from here on the shop must never use /api/.
    await page.getByRole('link', { name: 'Visit the demo shop for Tinker Town Toys' }).click();
    await expect(page).toHaveURL(/\/shop\/demo\/toys$/);
    const shopCalls: string[] = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) shopCalls.push(r.method() + ' ' + r.url()); });

    const banner = page.getByRole('region', { name: 'Demo shop notice' });
    await expect(banner).toContainText('DEMO SHOP: orders are not real');
    await expect(page).toHaveTitle(/^\[DEMO\]/);

    await page.getByRole('link', { name: 'Shop all products' }).click();
    await expect(banner).toBeVisible();
    // Filters and quick view work from the made-up catalogue alone.
    await page.getByRole('radio', { name: /Soft toys/ }).check();
    await expect(page.getByRole('status', { name: 'Results' })).toHaveText('4 products');
    await page.getByRole('article').filter({ hasText: 'Teddy bear' }).hover();
    await page.getByRole('button', { name: 'Quick view of Teddy bear (30 cm)' }).click();
    await page.getByRole('dialog', { name: 'Teddy bear (30 cm)' }).getByRole('radio', { name: /Cream/ }).check();
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Plush dino' }).first().click();
    // Wait for the product page itself: while the list is still mounted every card has its own "Add to cart" button.
    await expect(page).toHaveURL(/\/shop\/demo\/toys\/p\/[0-9a-f-]+$/);
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { level: 1, name: 'Plush dino' })).toBeVisible();
    await expect(banner).toBeVisible();
    await main.getByRole('button', { name: /Add to cart/ }).click();
    await page.getByRole('link', { name: /^Cart/ }).click();
    await expect(banner).toBeVisible();
    await page.getByRole('link', { name: 'Checkout' }).first().click();
    await expect(banner).toBeVisible();
    await expect(page.getByRole('button', { name: 'Place demo order' })).toBeVisible();

    await page.getByLabel('Full name').fill('Demo Shopper');
    await page.getByLabel('Phone number').fill('9876543210');
    await page.getByLabel('Address line 1').fill('1 Test Lane');
    await page.getByLabel('City or town').fill('Mumbai');
    await page.getByLabel('Pincode').fill('400001');
    await page.getByRole('button', { name: 'Place demo order' }).click();

    await expect(page.getByRole('heading', { name: 'Demo order received' })).toBeVisible();
    await expect(page).toHaveURL(/\/shop\/demo\/toys\/order\/DEMO-/);
    await expect(banner).toBeVisible();
    await expect(page.getByText(/Nothing was ordered and no payment is needed/)).toBeVisible();
    await expect(page.getByText(/Open my UPI app|Pay by UPI/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Simulate shop confirming payment' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'See this order as the shop owner' })).toHaveAttribute('href', '/demo/toys?next=/online-orders');

    expect(shopCalls).toEqual([]);
  });

  test('a live /shop path never shows the demo banner and asks the real api', async ({ page }) => {
    const calls: string[] = [];
    await page.route('**/api/v1/shop/config', (route) => { calls.push(new URL(route.request().url()).pathname); return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SHOP_DISABLED', message: 'The online shop is not open.' } }) }); });
    await page.goto('/shop');
    await expect(page.getByRole('heading', { name: 'The shop is not open right now' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Demo shop notice' })).toHaveCount(0);
    expect(calls).toEqual(['/api/v1/shop/config']);
  });
});

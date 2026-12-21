import { expect, test } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

// The register is a fixed-viewport workspace: the page never scrolls, categories wrap
// instead of scrolling sideways, and the sidebar rests as a rail that overlays on hover.
for (const [w, h] of [[1900, 1000], [1440, 900], [1024, 700]] as const) {
  test(`register layout has no page or sideways scrolling at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await enterDemo(page);
    await openShift(page);
    await page.mouse.move(w / 2, h / 2);
    await page.waitForTimeout(400);

    const m = await page.evaluate(() => {
      const de = document.documentElement;
      const chips = document.querySelector('.chips')!;
      const grid = document.querySelector('.pos-scroll')!;
      return {
        pageScrolls: de.scrollHeight > de.clientHeight + 1 || document.body.scrollHeight > innerHeight + 1,
        chipsSideways: chips.scrollWidth > chips.clientWidth + 1,
        gridSideways: grid.scrollWidth > grid.clientWidth + 1,
      };
    });
    expect(m).toEqual({ pageScrolls: false, chipsSideways: false, gridSideways: false });
    // Shift/report menu lives in the top bar, not in the register toolbar.
    await expect(page.locator('.topbar').getByRole('button', { name: /^Reports/ })).toBeVisible();
    await expect(page.locator('.pos-bar').getByRole('button', { name: /Reports|Front counter/ })).toHaveCount(0);
    // No horizontal scrollbar in the rail's nav (offsetHeight - clientHeight - borders = scrollbar thickness).
    expect(await page.locator('.sidebar .nav').evaluate((n) => { const e = n as HTMLElement; return e.offsetHeight - e.clientHeight - (e.offsetHeight - e.getBoundingClientRect().height); })).toBe(0);
    const pay = (await page.getByTestId('pay').boundingBox())!;
    expect(pay.y + pay.height).toBeLessThanOrEqual(h);

    const sidebar = page.locator('.sidebar');
    const ordersLink = page.getByRole('link', { name: 'Sales & orders' });
    const linkY = (await ordersLink.boundingBox())!.y;
    const mainX = (await page.locator('.app-main').boundingBox())!.x;
    expect(Math.round((await sidebar.boundingBox())!.width)).toBe(76);
    await sidebar.hover();
    await page.waitForTimeout(400);
    expect(Math.round((await sidebar.boundingBox())!.width)).toBe(248);
    // The labels must come back with the width (regression: blank expanded rail).
    await expect(sidebar.getByText('Sales & orders', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('Workspace', { exact: true })).toBeVisible();
    await expect(sidebar.getByText('Storefront', { exact: true })).toBeVisible();
    expect((await page.locator('.app-main').boundingBox())!.x).toBe(mainX);
    // Nav items must not shift vertically when the rail expands (mis-click risk).
    expect((await ordersLink.boundingBox())!.y).toBe(linkY);
    await ordersLink.click();
    await expect(page).toHaveURL(/\/orders/);
  });
}

test('compact layout is a one-row-per-product table with circular artwork', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enterDemo(page);
  await openShift(page);
  await page.getByRole('button', { name: 'Compact product layout' }).click();
  const table = page.getByRole('table', { name: 'Products' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveText(['Product', 'Variant', 'SKU', 'Stock', 'Price', 'In cart']);
  expect(await table.getByRole('row').count()).toBeGreaterThan(5);
  const art = table.locator('.product-row-art').first();
  const box = (await art.boundingBox())!;
  expect(Math.round(box.width)).toBe(Math.round(box.height));
  expect(await art.evaluate((e) => getComputedStyle(e).borderRadius)).toBe('50%');
  // Clicking anywhere on a row adds the product.
  await table.getByRole('row').nth(1).click({ position: { x: 600, y: 20 } });
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  // No page / sideways scrolling in table mode either.
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= document.documentElement.clientHeight + 1)).toBe(true);
  await page.screenshot({ path: '/tmp/claude-0/s/636738865289/scratchpad/table-view.png' });
});

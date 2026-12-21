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

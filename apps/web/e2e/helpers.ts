import { expect, type Page } from '@playwright/test';

/** Enter the isolated sandbox via the sign-in screen. */
export async function enterDemo(page: Page) {
  await page.goto('/signin');
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await expect(page.getByRole('region', { name: 'Demo mode notice' })).toBeVisible();
}

/** Opens a shift on the first register with the given opening cash (whole units via keypad). */
export async function openShift(page: Page, opening = '500') {
  await page.goto('/pos');
  const heading = page.getByRole('heading', { name: 'Open a shift' });
  const search = page.getByRole('searchbox', { name: /Search products/ });
  await heading.or(search).first().waitFor();
  if (await heading.isVisible()) {
    await page.getByLabel('Register').selectOption({ index: 1 });
    for (const d of opening) await page.getByRole('group', { name: 'Numeric keypad' }).getByRole('button', { name: d, exact: true }).click();
    await page.getByRole('button', { name: 'Open shift' }).click();
  }
  await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible();
}

/** Types like a keyboard-wedge scanner: very fast, then Enter. */
export async function scan(page: Page, code: string) {
  await page.keyboard.type(code, { delay: 0 });
  await page.keyboard.press('Enter');
}
export const cartTotal = (page: Page) => page.getByTestId('cart-total');

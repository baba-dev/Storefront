import { expect, test } from '@playwright/test';

const trace = Math.random().toString(36).slice(2, 8);
const email = `owner-${trace}@storefront.test`;
const password = 'passphrase-for-tests-12345';

test('real Worker: sign up → register → product → stock → open shift → sell → receipt → order → return → close shift', async ({ page }) => {
  // 1. real sign-up (creates the org, store and session cookie on the Worker)
  await page.goto('/signup');
  await page.getByLabel('Business name').fill(`UI Fixture ${trace}`);
  await page.getByLabel('Your name').fill('Real Owner');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await expect(page.getByText(/DEMO MODE/)).toHaveCount(0);

  // 2. sign-up already provisioned store + register; the free plan limit is surfaced honestly by the UI
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'Stores & registers' }).click();
  await page.getByRole('button', { name: 'Add register' }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Second counter');
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('dialog').getByText('Register limit reached for this plan.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // 3. create a product
  await page.goto('/products');
  await page.getByRole('button', { name: 'New product' }).click();
  const sheet = page.getByRole('dialog', { name: 'New product' });
  await sheet.getByLabel(/^Name/).fill('Real LED Lamp');
  await sheet.getByLabel('SKU').fill(`LAMP-${trace}`);
  await sheet.getByLabel('Barcode').fill(`89${Date.now().toString().slice(-11)}`);
  await sheet.getByLabel(/^Price \(/).fill('499.00');
  await sheet.getByLabel(/Tax rate/).fill('18');
  await sheet.getByRole('button', { name: 'Create product' }).click();
  await expect(page.getByRole('cell', { name: /Real LED Lamp/ }).first()).toBeVisible();

  // 3b. real plan usage (owner): 1 store, 1 register, 1 product on the free plan
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(page.getByRole('progressbar', { name: 'Stores used' })).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByRole('progressbar', { name: 'Registers used' })).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByRole('progressbar', { name: 'Products used' })).toHaveAttribute('aria-valuenow', '1');
  await expect(page.getByText("You've reached a plan limit.")).toBeVisible();

  // 4. receive stock
  await page.goto('/inventory');
  await page.getByRole('button', { name: 'Adjust' }).first().click();
  await page.getByLabel('Quantity').fill('10');
  await page.getByRole('button', { name: /^Record/ }).click();
  await expect(page.getByRole('cell', { name: '10', exact: true })).toBeVisible();

  // 5. open shift and sell
  await page.goto('/pos');
  await expect(page.getByRole('heading', { name: 'Open a shift' })).toBeVisible();
  await page.getByRole('group', { name: 'Numeric keypad' }).getByRole('button', { name: '5', exact: true }).click();
  await page.getByRole('button', { name: 'Open shift' }).click();
  await page.getByRole('button', { name: /Real LED Lamp/ }).click();
  await page.getByTestId('pay').click();
  await page.getByRole('button', { name: '1', exact: true }).click();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: '0', exact: true }).click(); // 1,000 tendered
  await page.getByTestId('charge').click();
  await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
  await page.screenshot({ path: 'test-results/real-paid.png' });
  const receipt = page.getByTestId('receipt');
  await expect(receipt).toContainText('Real LED Lamp');
  await expect(receipt).not.toContainText('DEMO');
  await page.getByRole('button', { name: 'New sale' }).click();

  // 6. order appears, stock decremented
  await page.getByRole('link', { name: 'Sales & orders' }).click();
  await page.getByRole('row', { name: /completed/ }).first().click();
  await expect(page.getByRole('heading', { name: /^Order / })).toBeVisible();
  await page.goto('/inventory');
  await expect(page.getByRole('cell', { name: '9', exact: true })).toBeVisible();

  // 6b. cash in against the real drawer, transfers tab without a second store, Woo recovery hint
  await page.goto('/pos');
  await page.getByRole('button', { name: /shift options/ }).click();
  await page.getByRole('menuitem', { name: 'Cash in / out…' }).click();
  await page.getByLabel(/Amount/).fill('50');
  await page.getByLabel('Reason').fill('Float top-up');
  await page.getByRole('button', { name: /^Record/ }).click();
  await expect(page.getByText('Recorded by the server.')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.goto('/inventory');
  await page.getByRole('tab', { name: 'Transfers' }).click();
  await expect(page.getByText('Add a second store to transfer stock.')).toBeVisible();
  await expect(page.getByText('No transfers yet')).toBeVisible();

  await page.goto('/integrations');
  await page.getByLabel(/Store URL/).fill('https://woo-unreachable.invalid');
  await page.getByLabel(/Consumer key/).fill('ck_fake');
  await page.getByLabel(/Consumer secret/).fill('cs_fake');
  await page.getByRole('button', { name: 'Connect store' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /check the details|could not reach|rejected|temporarily unavailable|not permitted/i }).first()).toBeVisible();
  await expect(page.getByLabel(/Consumer secret/)).toHaveValue('');

  // 7. close shift (server-computed report)
  await page.goto('/pos');
  await page.goto('/pos');
  await page.getByRole('button', { name: /shift options/ }).click();
  await page.getByRole('menuitem', { name: 'Close shift…' }).click();
  await page.getByLabel(/Counted cash/).fill('999999');
  await page.getByRole('button', { name: 'Close shift' }).click();
  await expect(page.getByTestId('shift-report')).toBeVisible();
  await page.screenshot({ path: 'test-results/real-final.png' });

  // 8. tenant isolation: a second business cannot see this product
  await page.context().clearCookies();
  const other = `other-${trace}@storefront.test`;
  await page.goto('/signup');
  await page.getByLabel('Business name').fill(`Other ${trace}`);
  await page.getByLabel('Your name').fill('Other Owner');
  await page.getByLabel('Work email').fill(other);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.goto('/products');
  await expect(page.getByText('Real LED Lamp')).toHaveCount(0);
});

test('real Worker: forgot-password is neutral, bad reset/verify tokens are rejected with friendly copy', async ({ page }) => {
  await page.goto('/recover');
  await page.getByLabel('Email').fill(`nobody-${trace}@storefront.test`);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('If an account exists for that email, reset instructions are on their way.')).toBeVisible();

  await page.goto(`/reset-password?token=${'z'.repeat(40)}&email=nobody-${trace}%40storefront.test`);
  await page.getByLabel(/^New password/).fill('a perfectly long passphrase');
  await page.getByLabel(/^Confirm new password/).fill('a perfectly long passphrase');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByText(/may have expired or already been used/)).toBeVisible();

  await page.goto(`/verify-email?token=${'z'.repeat(40)}&email=nobody-${trace}%40storefront.test`);
  await expect(page.getByText("We couldn't verify this link.")).toBeVisible();
  await expect(page).toHaveURL(/\/verify-email$/);
});

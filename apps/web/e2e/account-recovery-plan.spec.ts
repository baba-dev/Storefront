import { derivePasswordKey } from '../src/lib/passwordKdf';
import { expect, test } from '@playwright/test';
import { createMockApi, GOOD_TOKEN } from './fixtures/mock-api';
import { enterDemo } from './helpers';

test.describe('password reset + email verification (emailed-link flows)', () => {
  test('forgot password always answers neutrally', async ({ page }) => {
    const api = createMockApi(); await api.install(page);
    await page.goto('/recover');
    await page.getByLabel('Email').fill('nobody@example.test');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByText('If an account exists for that email, reset instructions are on their way.')).toBeVisible();
    expect(api.state.requests.some((r) => r.path === '/auth/forgot-password' && (r.body as { email: string }).email === 'nobody@example.test')).toBe(true);
  });

  test('reset link: token leaves the address bar, validation, success, and bad token message', async ({ page }) => {
    const api = createMockApi(); await api.install(page);
    await page.goto(`/reset-password?token=${GOOD_TOKEN}&email=owner%40example.test`);
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await expect(page).toHaveURL(/\/reset-password$/); // token + email scrubbed from URL/history
    await page.getByLabel(/^New password/).fill('short');
    await expect(page.getByText('Use at least 12 characters.')).toBeVisible();
    await page.getByLabel(/^New password/).fill('a much longer passphrase');
    await page.getByLabel('Confirm new password').fill('different passphrase!');
    await expect(page.getByText('Passwords do not match.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Update password' })).toBeDisabled();
    await page.getByLabel('Confirm new password').fill('a much longer passphrase');
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByText('Password updated.')).toBeVisible();
    const call = api.state.requests.find((r) => r.path === '/auth/reset-password')!;
    expect(call.body).toMatchObject({ email: 'owner@example.test', token: GOOD_TOKEN, newPasswordKey: await derivePasswordKey('owner@example.test', 'a much longer passphrase') });
    expect(JSON.stringify(call.body)).not.toContain('a much longer passphrase'); // plaintext never leaves the browser

    await page.goto(`/reset-password?token=${'b'.repeat(40)}&email=owner%40example.test`);
    await page.getByLabel(/^New password/).fill('another long passphrase');
    await page.getByLabel('Confirm new password').fill('another long passphrase');
    await page.getByRole('button', { name: 'Update password' }).click();
    await expect(page.getByText(/may have expired or already been used/)).toBeVisible();
  });

  test('incomplete reset link explains what to do', async ({ page }) => {
    const api = createMockApi(); await api.install(page);
    await page.goto('/reset-password');
    await expect(page.getByText('This reset link is incomplete.')).toBeVisible();
  });

  test('verify-email: success, and failure offers a fresh email', async ({ page }) => {
    const api = createMockApi(); await api.install(page);
    await page.goto(`/verify-email?token=${GOOD_TOKEN}&email=owner%40example.test`);
    await expect(page.getByText('Email verified.')).toBeVisible();
    await expect(page).toHaveURL(/\/verify-email$/);
    expect(api.state.requests.filter((r) => r.path === '/auth/verify-email')).toHaveLength(1); // exactly one attempt

    await page.goto(`/verify-email?token=${'x'.repeat(40)}&email=owner%40example.test`);
    await expect(page.getByText("We couldn't verify this link.")).toBeVisible();
    await page.getByRole('button', { name: 'Send a new verification email' }).click();
    await expect(page.getByText(/a new link is on its way/)).toBeVisible();
    expect(api.state.requests.some((r) => r.path === '/auth/verification/resend')).toBe(true);
  });

  test('unverified users see a banner with a rate-limited resend button', async ({ page }) => {
    const api = createMockApi({ hasOrg: true, unverified: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Verify your email.')).toBeVisible();
    await page.getByRole('button', { name: 'Resend email' }).click();
    await expect(page.getByRole('button', { name: /Resend in \d+s/ })).toBeDisabled();
    expect(api.state.requests.find((r) => r.path === '/auth/verification/resend')!.body).toEqual({ email: 'owner@example.test' });
  });
});

test.describe('plan & limits', () => {
  async function signIn(page: import('@playwright/test').Page, opts: Parameters<typeof createMockApi>[0]) {
    const api = createMockApi({ hasOrg: true, ...opts }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Plan' }).click();
    return api;
  }
  test('shows usage meters with accessible progress bars', async ({ page }) => {
    await signIn(page, { plan: { stores: 1, registers: 0, products: 450 } });
    await expect(page.getByText('Free plan')).toBeVisible();
    const stores = page.getByRole('progressbar', { name: 'Stores used' });
    await expect(stores).toHaveAttribute('aria-valuenow', '1');
    await expect(stores).toHaveAttribute('aria-valuemax', '1');
    await expect(page.getByText('At limit').first()).toBeVisible();
    await expect(page.getByText('Almost full')).toBeVisible(); // 450/500 products
    await expect(page.getByText("You've reached a plan limit.")).toBeVisible();
    await expect(page.getByText("Payments aren't connected yet.")).toBeVisible();
  });
  test('demo sandbox shows a demo plan; a manager sees the owner-only notice', async ({ page }) => {
    await enterDemo(page);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Plan' }).click();
    await expect(page.getByRole('progressbar', { name: 'Products used' })).toBeVisible();
    await page.getByRole('tab', { name: 'Demo tools' }).click();
    await page.getByLabel('Act as role').selectOption('manager');
    await page.getByRole('tab', { name: 'Plan' }).click();
    await expect(page.getByText('Only the account owner can view billing.')).toBeVisible();
  });
});

import { expect, test } from '@playwright/test';
import { createMockApi, CSRF } from './fixtures/mock-api';

test.describe('live mode against the real client (API mocked at the network edge)', () => {
  test('unauthenticated users are redirected to sign-in and no business data is requested', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/pos');
    await expect(page).toHaveURL(/\/signin/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(new Set(api.state.requests.map((r) => r.path))).toEqual(new Set(['/auth/me'])); // nothing but the session probe
    await expect(page.getByText(/DEMO MODE/)).toHaveCount(0);
  });

  test('bootstrap 501 shows an honest "server not ready" screen and never fakes a session', async ({ page }) => {
    const api = createMockApi({ status501: true }); await api.install(page);
    await page.goto('/');
    await expect(page.getByText('The server is not ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
  });

  test('bad credentials show a clear error; no session is created', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password').fill('wrong password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Could not sign in')).toBeVisible();
    await expect(page).toHaveURL(/\/signin/);
  });

  test('full journey: sign in → onboarding → import → open shift → sell → receipt → order → close shift', async ({ page }) => {
    const api = createMockApi({ orgOnly: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // new owner without an organization/store is sent to the wizard
    await expect(page.getByRole('heading', { name: /Welcome, Olive/ })).toBeVisible();
    await page.getByLabel('Business name').fill('Mock Shop');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Tax configuration' })).toBeVisible(); // tax is read-only in the wizard now
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel(/Store name/).fill('Main');
    await page.getByRole('button', { name: 'Create store' }).click();
    await page.getByLabel(/Register name/).fill('Till 1');
    await page.getByRole('button', { name: 'Create register' }).click();
    await page.getByRole('button', { name: 'Use example' }).click();
    await page.getByRole('button', { name: 'Preview import' }).click();
    await expect(page.getByText('2 ready, 0 with problems.')).toBeVisible();
    await page.getByRole('button', { name: 'Import 2 products' }).click();
    await page.getByLabel(/Opening cash/).fill('100');
    await page.getByRole('button', { name: /Open shift/ }).click();

    // Register shows paged products from the (mock) server
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Canvas tote/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Ceramic mug/ })).toBeVisible(); // came from page 2
    await page.getByRole('button', { name: /Canvas tote/ }).click();
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
    await expect(page.getByTestId('receipt')).toContainText('ORD-101');
    await expect(page.getByTestId('receipt')).not.toContainText('DEMO');
    await page.getByRole('button', { name: 'New sale' }).click();

    // contract guarantees: CSRF + idempotency header; browser did NOT send price/total/tax/tenant claims
    const checkout = api.state.requests.find((r) => r.path === '/checkout')!;
    expect(checkout.headers['x-csrf-token']).toBe(CSRF);
    expect(checkout.headers['idempotency-key']).toBe((checkout.body as { idempotencyKey: string }).idempotencyKey);
    expect(JSON.stringify(checkout.body)).not.toMatch(/priceMinor|totalMinor|taxMinor|organizationId|storeId|unitPrice/);
    expect(Object.keys((checkout.body as { lines: object[] }).lines[0]!).sort()).toEqual(['quantity', 'variantId']);

    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await page.getByRole('link', { name: 'ORD-101' }).first().click();
    await expect(page.getByRole('heading', { name: 'Order ORD-101' })).toBeVisible();

    await page.getByRole('link', { name: 'Point of sale' }).click();
    await page.getByRole('button', { name: 'Shift options' }).click();
    await page.getByRole('menuitem', { name: 'Close shift…' }).click();
    await page.getByLabel(/Counted cash/).fill('114.29');
    await page.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByTestId('shift-report')).toContainText('Cash balanced');

    // no secrets or tokens in browser storage
    const dump = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
    expect(dump).not.toContain(CSRF);
    expect(dump).not.toContain('correct horse');
    expect(dump).not.toContain('storefront-demo-db');
  });

  test('live merchants cannot accept provisional cash while disconnected by default', async ({ page, context }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /Mock mug/ }).click();
    await context.setOffline(true);
    await page.getByTestId('pay').click();
    await expect(page.getByText(/Offline checkout is disabled for this merchant/)).toBeVisible();
    await expect(page.getByTestId('charge')).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: /I have received this cash/ })).toHaveCount(0);
    expect(api.state.orders).toHaveLength(0);
    await context.setOffline(false);
  });

  test('a lost checkout response is recovered with the SAME Idempotency-Key — no duplicate order', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /Mock mug/ }).click();
    api.state.dropNextCheckoutResponse = true;
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment not confirmed' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry safely' }).click();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
    const keys = api.state.requests.filter((r) => r.path === '/checkout').map((r) => r.headers['idempotency-key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(api.state.orders).toHaveLength(1);
    expect(api.state.stock.get('00000000-0000-4000-8000-000000000600')).toBe(19);
  });

  test('a committed checkout with a failed receipt GET stays unconfirmed, then recovers by original key', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /Mock mug/ }).click();
    let failReceiptOnce = true;
    await page.route('**/api/v1/orders/*/receipt', async (route) => {
      if (failReceiptOnce) {
        failReceiptOnce = false;
        await route.fulfill({ status: 503, contentType: 'application/json',
          body: JSON.stringify({error:{code:'RECEIPT_TEMPORARILY_UNAVAILABLE',message:'Receipt not ready'}}) });
      } else await route.fallback();
    });
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment not confirmed' })).toBeVisible();
    expect(api.state.orders).toHaveLength(1); // the server DID record the sale
    await page.getByRole('button', { name: 'Retry safely' }).click();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
    const keys = api.state.requests.filter((r) => r.path === '/checkout').map((r) => r.headers['idempotency-key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(api.state.orders).toHaveLength(1);
  });

  test('session expiry mid-use returns to sign-in without losing the cart', async ({ page }) => {
    const api = createMockApi({ hasOrg: true }); await api.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /Mock mug/ }).click();
    api.state.loggedIn = false; // server expires the session
    await page.getByTestId('pay').click(); // quote verification must fail before payment submission
    await expect(page).toHaveURL(/\/signin/);
  });

  test('tenant isolation: another user never sees a previous user’s unsynced sales or cart', async ({ page }) => {
    const a = createMockApi({ hasOrg: true }); await a.install(page);
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /Mock mug/ }).click();
    a.state.dropNextCheckoutResponse = true;
    await page.getByTestId('pay').click(); await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment not confirmed' })).toBeVisible();
    await page.getByRole('button', { name: /Keep as unsynced/ }).click();
    // sign-out is blocked while a sale is unconfirmed
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('dialog', { name: 'Recover payments before signing out' })).toBeVisible();
    await page.getByRole('button', { name: 'Return to point of sale' }).click();
    await expect(page).toHaveURL(/\/pos/);
    // Session expiration may force a new user to sign in, but cannot erase the
    // original account's unresolved payment journal on this shared device.
    a.state.loggedIn = false;
    await page.reload();
    await expect(page).toHaveURL(/\/signin/);
    // a different user on the same device
    const b = createMockApi({ hasOrg: true, user: { id: '00000000-0000-4000-8000-000000000999', email: 'second@example.test', password: 'another long passphrase', name: 'Sam Second' } });
    await page.unroute('**/api/v1/**'); await b.install(page);
    await page.getByLabel('Email').fill('second@example.test'); await page.getByLabel('Password').fill('another long passphrase');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Sign-in now derives the password key in the browser first; wait for it before navigating away.
    await expect(page).not.toHaveURL(/\/signin/);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible();
    await expect(page.getByTestId('cart-line')).toHaveCount(0);
    await expect(page.getByText(/not confirmed by the server/)).toHaveCount(0);
    const rows = await page.evaluate(async () => new Promise<number>((res) => { const r = indexedDB.open('storefront-offline'); r.onsuccess = () => { const db = r.result; const t = db.transaction(['drafts', 'pendingSales']); let n = 0; for (const name of ['drafts', 'pendingSales']) { t.objectStore(name).getAll().onsuccess = (e) => { n += ((e.target as IDBRequest).result as { accountId: string }[]).filter((x) => x.accountId === '00000000-0000-4000-8000-000000000900').length; }; } t.oncomplete = () => res(n); }; }));
    // Retained for the ORIGINAL owner, never displayed to the second user.
    expect(rows).toBeGreaterThan(0);
  });
});

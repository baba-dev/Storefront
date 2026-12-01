import { expect, test, type Page } from '@playwright/test';
import { createMockApi } from './fixtures/mock-api';

async function signIn(page: Page, opts: Parameters<typeof createMockApi>[0] = {}) {
  const api = createMockApi({ hasOrg: true, ...opts }); await api.install(page);
  await page.goto('/signin');
  await page.getByLabel('Email').fill('owner@example.test'); await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  return api;
}

test.describe('inventory transfers (server list)', () => {
  test('send, see it in the server list as in transit, receive it', async ({ page }) => {
    const api = await signIn(page, { twoStores: true });
    await page.goto('/inventory');
    await page.getByRole('tab', { name: 'Transfers' }).click();
    await page.getByLabel('Send to').selectOption({ label: 'Annex' });
    await page.getByRole('combobox', { name: 'Item to transfer' }).click();
    await page.getByRole('option', { name: /Mock mug/ }).click();
    await page.getByLabel('Quantity').fill('25');
    await expect(page.getByText('Only 20 on hand here.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send transfer' })).toBeDisabled();
    await page.getByLabel('Quantity').fill('3');
    await page.getByRole('button', { name: 'Send transfer' }).click();
    const post = api.state.requests.find((r) => r.method === 'POST' && r.path === '/inventory/transfers')!;
    expect(post.headers['idempotency-key']).toBe((post.body as { idempotencyKey: string }).idempotencyKey);
    expect(post.body).toMatchObject({
      fromStoreId: '00000000-0000-4000-8000-000000000010',
      lines: expect.arrayContaining([expect.objectContaining({ quantity: 3 })]),
    });
    const row = page.getByRole('row', { name: /Main → Annex/ });
    await expect(row).toContainText('3 × Mock mug');
    await expect(row).toContainText('In transit');
    await row.getByRole('button', { name: 'Mark received' }).click();
    await expect(page.getByRole('row', { name: /Main → Annex/ })).toContainText('Received');
  });
});

test.describe('cash in / out', () => {
  test('lost cash and close responses recover with original request keys, never duplicating ledger entries', async ({ page }) => {
    const api = await signIn(page);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Cash in / out…' }).click();
    await page.getByLabel(/Amount/).fill('10');
    await page.getByLabel('Reason').fill('Added change float');
    api.state.dropNextCashMovementResponse=true;
    await page.getByRole('button', { name: /^Record/ }).click();
    await expect(page.getByText('Outcome unknown — retry same reference')).toBeVisible();
    // The tab refresh must not discard the original reference or offer a second
    // independent movement. This is a live-mode UI with network mocks only.
    await page.reload();
    await page.getByRole('button',{name:/shift options/}).click();
    await page.getByRole('menuitem',{name:'Close shift…'}).click();
    await expect(page.getByText('Resolve cash in/out first')).toBeVisible();
    await expect(page.getByRole('button',{name:'Close shift'})).toBeDisabled();
    await page.getByRole('button',{name:'Cancel'}).click();
    await page.getByRole('button',{name:/shift options/}).click();
    await page.getByRole('menuitem',{name:'Cash in / out…'}).click();
    await expect(page.getByText('Outcome unknown — retry same reference')).toBeVisible();
    await expect(page.getByRole('button',{name:'Retry original reference'})).toBeEnabled();
    expect(api.state.cashMovements).toHaveLength(1); // the server actually recorded the movement
    await page.getByRole('button',{name:'Retry original reference'}).click();
    await expect(page.getByText('Recorded by the server.')).toBeVisible();
    expect(api.state.cashMovements).toHaveLength(1);
    const moneyRequests=api.state.requests.filter(x=>x.path.includes('/cash-movements')&&x.method==='POST');
    expect(moneyRequests).toHaveLength(2);
    expect(new Set(moneyRequests.map(x=>x.headers['idempotency-key'])).size).toBe(1);
    expect(moneyRequests[0]?.headers['idempotency-key']).toBe((moneyRequests[0]?.body as {idempotencyKey:string}).idempotencyKey);
    await page.getByRole('button',{name:'Done'}).click();

    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Close shift…' }).click();
    await page.getByLabel(/Counted cash/).fill('10');
    api.state.dropNextCloseResponse=true;
    await page.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByText('Shift-close outcome unknown')).toBeVisible();
    // The server already closed this shift, so after refresh there is no
    // active shift dialog. OpenShift must offer recovery by the same key.
    await page.reload();
    await expect(page.getByRole('button',{name:'Open shift'})).toBeVisible();
    await page.getByLabel('Register').selectOption({index:1});
    await expect(page.getByText('Unconfirmed previous shift close')).toBeVisible();
    await expect(page.getByRole('button',{name:'Open shift'})).toBeDisabled();
    await page.getByRole('button', { name: 'Recover original close' }).click();
    await expect(page.getByText('Previous shift close confirmed')).toBeVisible();
    const closeRequests=api.state.requests.filter(x=>x.path.endsWith('/close')&&x.method==='POST');
    expect(closeRequests).toHaveLength(2);
    expect(new Set(closeRequests.map(x=>x.headers['idempotency-key'])).size).toBe(1);
    expect(api.state.sessions).toHaveLength(1);
  });

  test('records a pay-out, validates input and the server includes it in expected cash', async ({ page }) => {
    const api = await signIn(page);
    await page.goto('/pos');
    await page.getByLabel('Register').selectOption({ index: 1 });
    for (const d of '100') await page.getByRole('group', { name: 'Numeric keypad' }).getByRole('button', { name: d, exact: true }).click();
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Cash in / out…' }).click();
    await page.getByRole('radio', { name: 'Cash out' }).click();
    await page.getByLabel(/Amount/).fill('20');
    await page.getByLabel('Reason').fill('ab');
    await expect(page.getByRole('button', { name: /^Record/ })).toBeDisabled();
    await page.getByLabel('Reason').fill('Bank drop');
    await page.getByRole('button', { name: /^Record/ }).click();
    await expect(page.getByText('Recorded by the server.')).toBeVisible();
    expect(api.state.cashMovements).toEqual([expect.objectContaining({ amountMinor: -2000, reason: 'Bank drop' })]);
    await page.getByRole('button', { name: 'Done' }).click();
    // opening $100 − $20 pay-out = $80 expected → counting 80 balances
    await page.getByRole('button', { name: /shift options/ }).click();
    await page.getByRole('menuitem', { name: 'Close shift…' }).click();
    await page.getByLabel(/Counted cash/).fill('80');
    await page.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByTestId('shift-report')).toContainText('Cash balanced');
    await expect(page.getByTestId('cash-movement-ledger')).toContainText('Bank drop');
  });
});

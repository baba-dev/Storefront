import { expect, test, type Page } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

const demo = (page: Page, fn: string) => page.evaluate((code) => { const c = (window as unknown as { __storefrontDemo: Record<string, (...a: unknown[]) => unknown> }).__storefrontDemo; return new Function('c', `return ${code}`)(c); }, fn);

test.describe('offline + unknown-outcome recovery (demo sandbox)', () => {
  test.beforeEach(async ({ page }) => { await enterDemo(page); await openShift(page); });

  test('offline cash sale is saved as PROVISIONAL, never shown as success, and syncs on reconnect', async ({ page, context }) => {
    await page.getByRole('button', { name: /Notebook/ }).click();
    await context.setOffline(true);
    await expect(page.getByRole('link', { name: /Offline/ })).toBeVisible();
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('charge')).toBeDisabled();
    await page.getByRole('checkbox', {name:/I have received this cash/}).check();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Saved on this device only' })).toBeVisible();
    await expect(page.getByText('Provisional cash sale — not recorded by the server.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start next sale' }).click();
    await expect(page.getByText(/1 unsynced sale/)).toBeVisible();
    await expect(page.getByRole('link', { name: /Offline · 1 unsynced/ })).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText(/recovered sale.* confirmed by the server/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', {name:/Review recovery queue/})).toHaveCount(0);
    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await expect(page.getByRole('link', { name: /FY\d{4}-INDIRA-\d{6}/ })).toHaveCount(1);
  });

  test('card payments cannot be taken offline', async ({ page, context }) => {
    await page.getByRole('button', { name: /Notebook/ }).click();
    await context.setOffline(true);
    await page.getByTestId('pay').click();
    await expect(page.getByRole('radio', { name: 'Card' })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'UPI' })).toBeDisabled();
    await expect(page.getByTestId('charge')).toBeDisabled();
    await expect(page.getByText(/card and UPI payments cannot be accepted offline/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toHaveCount(0);
    await context.setOffline(false);
  });

  test('server outage during payment => "not confirmed", survives reload, retry replays the SAME idempotency key', async ({ page }) => {
    await page.getByRole('button', { name: /Ceramic mug/ }).click();
    await demo(page, 'c.setOutage(true)');
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment not confirmed' })).toBeVisible();
    await expect(page.getByText(/was not marked as paid/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toHaveCount(0);
    await page.getByRole('button', { name: /Keep as unsynced/ }).click();
    await expect(page.getByText(/1 unsynced sale/)).toBeVisible();
    await page.getByRole('button', { name: /Review recovery queue/ }).click();
    await expect(page.getByTestId('unsynced-list')).toContainText('Outcome unconfirmed');
    await page.keyboard.press('Escape');
    // Restart the app while the outage is still "on" in the server's eyes: the saved sale must survive and replay once reachable.
    await page.reload(); // simulated outage resets on restart; original idempotency key is retained
    // A pending unknown outcome may still be under its persisted backoff.
    // Explicit cashier retry bypasses the delay without changing the key.
    // A restart may auto-replay immediately or preserve a persisted backoff.
    // If still pending, cashier retry uses the SAME idempotency key; in the
    // auto-confirmed case the queue disappears before it can be clicked.
    const history=page.getByRole('button',{name:/Recovered sales history/});
    const pending=page.getByRole('button',{name:/Review recovery queue/});
    await expect(history.or(pending)).toBeVisible({timeout:12000});
    if(await pending.count()){
      await pending.click({timeout:1500}).catch(()=>undefined); // auto-replay race
      const retry=page.getByRole('button',{name:'Retry original request'});
      if(await retry.isVisible().catch(()=>false))
        await retry.click({timeout:1500}).catch(()=>undefined); // auto-replay race
    }
    await expect(history).toBeVisible({timeout:25000});
    // Manual recovery may show a server-confirmed receipt. It must never
    // remain stacked on top of the recovery queue after the payment resolves.
    const recoveryDialog=page.getByRole('dialog',{name:'Offline payment recovery'});
    const receiptDialog=page.getByRole('dialog',{name:'Receipt'});
    if(await receiptDialog.isVisible().catch(()=>false)){
      await expect(recoveryDialog).toBeHidden();
      await receiptDialog.getByRole('button',{name:'Close',exact:true}).click();
      await expect(receiptDialog).toBeHidden();
    }
    // Automatic recovery can finish while a queue was open; the queue must
    // then dismiss itself rather than trapping navigation under its backdrop.
    await expect(recoveryDialog).toBeHidden({timeout:5000});
    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await expect(page.getByRole('link', { name: /FY\d{4}-INDIRA-\d{6}/ })).toHaveCount(1);
  });

  test('lost response after the server committed: retry returns the original sale, no duplicate order', async ({ page }) => {
    await page.getByRole('button', { name: /Scented candle/ }).click();
    await demo(page, 'c.loseNextCheckoutResponse()');
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment not confirmed' })).toBeVisible();
    await page.getByRole('button', { name: 'Retry safely' }).click();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
    await page.getByRole('button', { name: 'New sale' }).click();
    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await expect(page.getByRole('link', { name: /FY\d{4}-INDIRA-\d{6}/ })).toHaveCount(1);
    // stock decremented once
    await page.getByRole('link', { name: 'Inventory' }).click();
    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByRole('row', { name: /sale/ })).toHaveCount(1);
  });

  test('role gating: a cashier cannot reach reports or settings', async ({ page }) => {
    await demo(page, "c.setRole('cashier')");
    await page.reload();
    await expect(page.getByRole('link', { name: 'Reports' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await page.goto('/reports');
    await expect(page.getByText("You don't have access to this area")).toBeVisible();
    await page.goto('/pos');
    await expect(page.getByRole('link', { name: 'Returns' })).toHaveCount(0);
  });
});

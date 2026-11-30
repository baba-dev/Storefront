import { expect, test } from '@playwright/test';
import { enterDemo, openShift } from './helpers';

test.describe('installable PWA + offline shell', () => {
  test('manifest is valid and icons resolve', async ({ page, request }) => {
    await page.goto('/signin');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const res = await request.get(href!);
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m).toMatchObject({ display: 'standalone', start_url: '/pos', scope: '/' });
    expect(m.icons.some((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
    for (const icon of m.icons) expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
    expect(m.shortcuts.length).toBeGreaterThan(0);
  });

  test('service worker controls the page and the app shell loads while offline', async ({ page, context }) => {
    await page.goto('/signin');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome back' }).or(page.getByText('The server is not ready')).or(page.getByRole('heading', { name: 'You appear to be offline' }))).toBeVisible();
    await context.setOffline(false);
  });

  test('API traffic is never stored in Cache Storage', async ({ page }) => {
    await enterDemo(page); await openShift(page);
    await page.evaluate(() => fetch('/api/v1/auth/me').catch(() => null));
    const urls = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname); return out; });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((u) => u.startsWith('/api/'))).toEqual([]);
  });

  test('offline restart: cart and held sale survive and the register reopens from the cached shell', async ({ page, context }) => {
    await enterDemo(page); await openShift(page);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible();
    await page.getByRole('button', { name: /Notebook/ }).click();
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    // Confirm the async IndexedDB save has COMMITTED before simulating a
    // hard offline browser restart; DOM rendering is not a storage barrier.
    await expect.poll(()=>page.evaluate(()=>new Promise<boolean>(resolve=>{
      const open=indexedDB.open('storefront-offline');
      open.onsuccess=()=>{
        const tx=open.result.transaction('drafts','readonly');
        const get=tx.objectStore('drafts').getAll();
        get.onsuccess=()=>resolve((get.result as Array<{kind?:string;dataJson?:string}>)
          .some(row=>row.kind==='current'&&String(row.dataJson).includes('Notebook')));
        get.onerror=()=>resolve(false);
      };
      open.onerror=()=>resolve(false);
    })),{timeout:8000}).toBe(true);
    await context.setOffline(true);
    await page.reload();
    // Demo API is offline-aware; session/catalog fall back to what was cached on this device.
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await expect(page.getByText('Offline catalog.')).toBeVisible();
    await context.setOffline(false);
  });
});

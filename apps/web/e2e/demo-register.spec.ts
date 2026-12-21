import { expect, test } from '@playwright/test';
import { cartTotal, enterDemo, openShift, scan } from './helpers';

test.describe('demo sandbox + register', () => {
  test.beforeEach(async ({ page }) => { await enterDemo(page); });

  test('demo mode is unmistakable everywhere', async ({ page }) => {
    await expect(page.getByText(/DEMO MODE — sample data only/)).toBeVisible();
    await expect(page).toHaveTitle(/^\[DEMO\]/);
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'demo');
    await openShift(page);
    await page.getByRole('button', { name: /Wireless earbuds/ }).click();
    await page.getByTestId('pay').click();
    await page.getByTestId('charge').click();
    await expect(page.getByTestId('receipt').getByText('DEMO — NOT A REAL SALE')).toBeVisible();
  });

  test('scan → pay cash → receipt → order → return → close shift', async ({ page }) => {
    await openShift(page, '500');
    // Barcode scanner capture with focus on the page body (not in a field)
    await scan(page, '8901000000011');
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await scan(page, '8901000000011');
    await expect(page.getByTestId('cart-count')).toHaveText('2 items');
    await scan(page, '8901000000127'); // notebook
    await expect(page.getByTestId('cart-line')).toHaveCount(2);
    await expect(page.getByTestId('announcer-polite')).toContainText(/Notebook/);
    // unknown code gives an explicit error (no silent failure)
    await scan(page, '0000000000000');
    await expect(page.getByText(/No product found for/).first()).toBeVisible();

    const total = await cartTotal(page).innerText();
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('amount-due')).toHaveText(total);
    await page.getByRole('button', { name: '1', exact: true }).click(); // keypad: 1 → whole units
    await page.getByRole('button', { name: '0', exact: true }).click();
    await page.getByRole('button', { name: '0', exact: true }).click();
    await page.getByRole('button', { name: '0', exact: true }).click();
    await page.getByRole('button', { name: '0', exact: true }).click();
    await page.getByRole('button', { name: '0', exact: true }).click(); // 100,000 → over-tender
    await expect(page.getByTestId('change')).not.toHaveText(/^₹0\.00$/);
    await page.getByTestId('charge').click();
    await expect(page.getByRole('heading', { name: 'Payment recorded' })).toBeVisible();
    await expect(page.getByTestId('change-due')).toBeVisible();
    const orderNum = /FY\d{4}-INDIRA-\d{6}/;
    await expect(page.getByTestId('receipt')).toContainText(orderNum);
    await page.getByRole('button', { name: 'New sale' }).click();
    await expect(page.getByTestId('cart-line')).toHaveCount(0);

    // Order shows up in the back office
    await page.getByRole('link', { name: 'Sales & orders' }).click();
    await page.getByRole('link', { name: orderNum }).first().click();
    await expect(page.getByRole('heading', { name: /Order FY\d{4}-INDIRA-\d{6}/ })).toBeVisible();

    // Return one earbud with restock
    await page.getByRole('button', { name: 'Return items' }).click();
    await page.getByLabel('Return qty').first().fill('1');
    await expect(page.getByRole('checkbox',{name:/Restock Wireless earbuds/})).toBeChecked();
    await page.getByRole('checkbox',{name:/Restock Wireless earbuds/}).uncheck();
    await expect(page.getByRole('checkbox',{name:/Restock Wireless earbuds/})).not.toBeChecked();
    await page.getByRole('button', { name: /^Refund/ }).click();
    await expect(page.getByText('Return recorded by the server.')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('partially returned').first()).toBeVisible();

    // Close shift: server-computed report
    await page.getByRole('link', { name: 'Point of sale' }).click();
    await page.getByRole('button', { name: 'Shift options' }).click();
    await page.getByRole('menuitem', { name: 'Close shift…' }).click();
    await page.getByLabel(/Counted cash/).fill('999999');
    await page.getByRole('button', { name: 'Close shift' }).click();
    await expect(page.getByTestId('shift-report')).toContainText('Cash variance');
  });

  test('search, categories, Enter on exact SKU, keyboard shortcuts', async ({ page }) => {
    await openShift(page);
    await page.keyboard.press('/');
    await expect(page.getByRole('searchbox', { name: /Search products/ })).toBeFocused();
    await page.keyboard.type('mug');
    await expect(page.getByRole('button', { name: /Ceramic mug/ })).toBeVisible();
    await page.getByRole('searchbox', { name: /Search products/ }).fill('CBL-003-B');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('cart-line')).toContainText('Black');
    await page.getByRole('searchbox', { name: /Search products/ }).fill('');
    await page.getByRole('button', { name: 'Home' }).click();
    await expect(page.getByRole('button', { name: /Scented candle/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Wireless earbuds/ })).toHaveCount(0);
    await page.keyboard.press('F4');
    await expect(page.getByRole('dialog', { name: 'Take payment' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('line discount, order discount and quantity keypad', async ({ page }) => {
    await openShift(page);
    await page.getByRole('button', { name: /Smart speaker/ }).click(); // 2,898.00
    await page.getByRole('button', { name: /^Quantity 1\. Edit/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: '3', exact: true }).click();
    await page.getByRole('button', { name: 'Set to 3' }).click();
    await expect(page.getByTestId('cart-count')).toHaveText('3 items');
    const before = await cartTotal(page).innerText();
    await page.getByRole('button', { name: 'Order discount' }).click();
    const dlg = page.getByRole('dialog', { name: 'Order discount' });
    await dlg.getByLabel('Value').fill('10');
    await dlg.getByRole('button', { name: 'Apply' }).click();
    await expect(cartTotal(page)).not.toHaveText(before);
    await expect(page.getByText('Discount').first()).toBeVisible();
  });

  test('favorites persist across reload and payment dialog owns keyboard input',async({page})=>{
    await openShift(page);
    await page.getByRole('button',{name:'Manage favorites'}).click();
    const dialog=page.getByRole('dialog',{name:'Register favorites'});
    await dialog.getByRole('textbox',{name:'Find a product to pin'}).fill('earbuds');
    await dialog.getByRole('button',{name:'Pin',exact:true}).click();
    await expect(dialog.getByRole('button',{name:'Unpin',exact:true})).toBeVisible();
    await dialog.getByRole('button',{name:'Done'}).click();
    await page.reload();
    await page.getByRole('button',{name:'Favorites (1)'}).click();
    await expect(page.getByRole('button',{name:/Wireless earbuds/})).toBeVisible();
    await expect(page.getByRole('button',{name:/Ceramic mug/})).toHaveCount(0);
    await page.getByRole('button',{name:/Wireless earbuds/}).click();
    await page.getByTestId('pay').click();
    await page.keyboard.press('F2');
    await expect(page.getByRole('dialog',{name:'Take payment'})).toBeVisible();
    await expect(page.getByTestId('cart-count')).toHaveText('1 item');
    await page.keyboard.press('Escape');
  });

  test('hold and resume a sale', async ({ page }) => {
    await openShift(page);
    await page.getByRole('button', { name: /Canvas tote bag/ }).click();
    await page.getByRole('button', { name: 'Hold sale (F2)' }).click();
    await expect(page.getByTestId('cart-line')).toHaveCount(0);
    await page.getByRole('button', { name: /^Held \(1\)/ }).click();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
  });

  test('cart survives a reload (no-loss restart)', async ({ page }) => {
    await openShift(page);
    await page.getByRole('button', { name: /Desk lamp/ }).click();
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
    await page.waitForTimeout(600);
    await page.reload();
    await expect(page.getByTestId('cart-line')).toHaveCount(1);
  });

  test('stock conflict is explained and nothing is charged', async ({ page }) => {
    await openShift(page);
    await page.goto('/settings');
    await page.getByRole('tab', { name: 'Demo tools' }).click();
    // add the single-unit item to the cart first (via the register), then sell it "elsewhere"
    await page.getByRole('link', { name: 'Point of sale' }).click();
    await page.getByRole('button', { name: /Ceramic mug/ }).click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('tab', { name: 'Demo tools' }).click();
    await page.getByRole('button', { name: 'Simulate last unit sold elsewhere' }).click();
    await page.getByRole('link', { name: 'Point of sale' }).click();
    await expect(page.getByTestId('pay')).toBeDisabled();
    await expect(page.getByText('Reduce quantities to available stock before payment.')).toBeVisible();
    await page.keyboard.press('F4');
    await expect(page.getByRole('dialog', { name: 'Take payment' })).toHaveCount(0);
  });
});


 test('Obsidian Ember cart indicator follows actual quantity and theme toggle preserves the sale', async ({ page }) => {
  await enterDemo(page); await openShift(page);
  const product = page.getByRole('list', { name: 'Products' }).getByRole('button', { name: /Wireless earbuds/ });
  await product.click();
  await expect(product).toHaveAttribute('data-in-cart', 'true');
  await expect(product.locator('.product-cart-count')).toHaveText('1 in cart');
  await product.click();
  await expect(product.locator('.product-cart-count')).toHaveText('2 in cart');
  const total = await cartTotal(page).innerText();
  const theme = await page.locator('html').getAttribute('data-theme');
  await page.getByRole('button', { name: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark');
  await expect(cartTotal(page)).toHaveText(total);
  await page.getByRole('button', { name: /Decrease quantity/ }).first().click();
  await expect(product.locator('.product-cart-count')).toHaveText('1 in cart');
  await page.getByRole('button', { name: /Remove Wireless earbuds/ }).click();
  await expect(product).toHaveAttribute('data-in-cart', 'false');
 });

test('register density persists and preserves the cart', async ({ page }) => {
  await enterDemo(page); await openShift(page);
  await page.getByRole('list', { name: 'Products' }).getByRole('button', { name: /Wireless earbuds/ }).click();
  const total = await cartTotal(page).innerText();
  await page.getByRole('button', { name: 'Compact product layout' }).click();
  await expect(page.locator('.pos')).toHaveAttribute('data-density', 'compact');
  await expect(cartTotal(page)).toHaveText(total);
  await page.reload();
  await expect(page.locator('.pos')).toHaveAttribute('data-density', 'compact');
  await expect(cartTotal(page)).toHaveText(total);
  await page.getByRole('button', { name: 'Comfortable product layout' }).click();
  await expect(page.locator('.pos')).toHaveAttribute('data-density', 'comfortable');
});

test('scanner sound preference is opt-in and persists without changing register state', async ({ page }) => {
  await enterDemo(page);
  await page.goto('/settings');
  await page.getByRole('tab', { name: 'Appearance & device' }).click();
  const sound = page.getByLabel('Play a short sound for accepted barcode scans', { exact: true });
  await expect(sound).not.toBeChecked();
  await sound.focus();
  await sound.press('Space');
  await expect(sound).toBeChecked();
  await page.reload();
  await page.getByRole('tab', { name: 'Appearance & device' }).click();
  await expect(sound).toBeChecked();
  await sound.focus();
  await sound.press('Space');
  await expect(sound).not.toBeChecked();
});

 test('focused scanner never turns a name search into a sale',async({page})=>{
  await enterDemo(page);await openShift(page);
  await page.getByRole('button',{name:'Focus scanner'}).click();
  const search=page.getByRole('searchbox',{name:/Search products/});
  await search.fill('Ceramic mug');await search.press('Enter');
  await expect(page.getByTestId('cart-line')).toHaveCount(0);
  await search.fill('8901000000097');await search.press('Enter');
  await expect(page.getByTestId('cart-line')).toContainText('Ceramic mug');
 });

 test('local customer display shows only cart estimates and clears on disconnect',async({page})=>{
  await enterDemo(page);await openShift(page);
  const popupPromise=page.waitForEvent('popup');
  await page.getByRole('button',{name:'Customer display'}).click();
  const display=await popupPromise;
  try{
    await expect(display.getByRole('heading',{name:'Customer display'})).toBeVisible();
    await page.getByRole('button',{name:/Wireless earbuds/}).click();
    await expect(display.getByText(/Wireless earbuds/)).toBeVisible();
    await expect(display.getByText('DEMO — sample data only')).toBeVisible();
    await expect(display.getByText('Estimated total')).toBeVisible();
    await page.getByTestId('pay').click();
    await expect(display.getByText('Please follow the cashier’s instructions.')).toBeVisible();
    await expect(display.getByText(/Wireless earbuds/)).toHaveCount(0);
    await page.keyboard.press('Escape');
  } finally{await page.getByRole('button',{name:'Disconnect display'}).click();}
  await expect.poll(()=>display.isClosed()).toBe(true);
 });

 test('gift receipt preview and print sheet omit prices and retain the demo label',async({page})=>{
  await enterDemo(page);await openShift(page);
  await page.getByRole('button',{name:/Wireless earbuds/}).click();await page.getByTestId('pay').click();await page.getByTestId('charge').click();
  await expect(page.getByTestId('receipt')).toContainText('TOTAL');
  await page.getByLabel('Receipt type').selectOption('gift');
  await expect(page.getByTestId('receipt')).toContainText('GIFT RECEIPT — NOT A TAX INVOICE');
  await expect(page.getByTestId('receipt')).toContainText('DEMO');
  await expect(page.getByTestId('receipt')).not.toContainText('TOTAL');
  await expect(page.locator('.receipt-sheet')).toContainText('GIFT RECEIPT — NOT A TAX INVOICE');
  await page.getByLabel('Receipt type').selectOption('standard');await expect(page.getByTestId('receipt')).toContainText('TOTAL');
 });


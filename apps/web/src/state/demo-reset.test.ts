import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { demoApi, demoControls } from '../api/demo/service';
import { DEMO_ACCOUNT_ID, holdCart, loadCurrentCart, listHeldCarts, saveCurrentCart } from '../lib/offline-db';
import { useCart } from './cart';
import { clearDemoLocalState, resetDemoShop } from './demo-reset';

const scope = { accountId: DEMO_ACCOUNT_ID, organizationId: 'o', storeId: 's', registerId: 'r' };

beforeEach(async () => { sessionStorage.clear(); useCart.getState().clear(); await demoControls.loadProfile('classic'); });

describe('demo local state', () => {
  it('clearDemoLocalState drops the saved cart, held carts and the in-memory cart', async () => {
    await saveCurrentCart(scope, { lines: [1] });
    await holdCart(scope, 'h1', 'Held', { lines: [2] });
    useCart.getState().add({ variantId: 'v', name: 'X', sku: 'X', unitPriceMinor: 100, taxRateBps: 0, trackStock: true });
    await clearDemoLocalState();
    expect(await loadCurrentCart(scope)).toBeNull();
    expect(await listHeldCarts(scope)).toHaveLength(0);
    expect(useCart.getState().lines).toHaveLength(0);
  });

  it('resetDemoShop re-seeds the shop, clears an outage, wipes local drafts and refreshes the user', async () => {
    await saveCurrentCart(scope, { lines: [1] });
    demoControls.setRole('cashier');
    demoControls.setOutage(true);
    const refresh = vi.fn(async () => {});
    const queryClient = new QueryClient();
    await resetDemoShop({ queryClient, refresh });
    expect(demoControls.isOutage()).toBe(false);
    expect(demoControls.getRole()).toBe('owner');
    expect(await loadCurrentCart(scope)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect((await demoApi.me()).role).toBe('owner');
  });
});

import type { QueryClient } from '@tanstack/react-query';
import { loadDemoControls } from '../api';
import { DEMO_ACCOUNT_ID, purgeOfflineAccount } from '../lib/offline-db';
import { useCart } from './cart';
import { getDemoOutlet } from './demo-outlet';
import { isDemoShopSlug } from '../lib/demo-shop-slugs';

/** Forget everything the browser stored locally for the demo: saved and held carts, cached shift, queued sales, and the live cart. */
export async function clearDemoLocalState(): Promise<void> {
  await purgeOfflineAccount(DEMO_ACCOUNT_ID);
  useCart.getState().clear();
}

/**
 * Forget the demo shop orders of the open outlet. A reset, or starting that outlet afresh, discards the register sandbox, so an order that
 * was already confirmed would point at a sale that no longer exists; they go together. Other outlets' orders are untouched.
 */
export async function forgetDemoShopOrders(): Promise<void> {
  const slug = getDemoOutlet();
  if (slug && isDemoShopSlug(slug)) (await import('../lib/demo-shop-orders')).clearDemoShopOrders(slug);
}

/**
 * Starting an outlet afresh (opening it from the picker) also discards its sandbox, but a visitor who placed an order in the shop first
 * and then opens the owner's side must still find it. Open and cancelled orders carry over: they reserve stock again in the new sandbox,
 * or hold none. Only orders whose payment was confirmed go, since their sale existed only in the discarded sandbox.
 */
export async function forgetConfirmedDemoShopOrders(): Promise<void> {
  const slug = getDemoOutlet();
  if (!slug || !isDemoShopSlug(slug)) return;
  const { listDemoShopOrders, clearDemoShopOrders, saveDemoShopOrder } = await import('../lib/demo-shop-orders');
  const keep = listDemoShopOrders(slug).filter((o) => !o.saleOrderId);
  clearDemoShopOrders(slug);
  for (const o of keep.reverse()) saveDemoShopOrder(o);
}

/** Put the active demo shop back to its seeded state, everywhere. Shared by the demo guide and Settings. */
export async function resetDemoShop({ queryClient, refresh }: { queryClient: QueryClient; refresh: () => Promise<void> }): Promise<void> {
  await forgetDemoShopOrders();
  await (await loadDemoControls()).reset();
  await clearDemoLocalState();
  queryClient.clear();
  await refresh();
}

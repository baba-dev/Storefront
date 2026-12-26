import type { QueryClient } from '@tanstack/react-query';
import { loadDemoControls } from '../api';
import { DEMO_ACCOUNT_ID, purgeOfflineAccount } from '../lib/offline-db';
import { useCart } from './cart';

/** Forget everything the browser stored locally for the demo: saved and held carts, cached shift, queued sales, and the live cart. */
export async function clearDemoLocalState(): Promise<void> {
  await purgeOfflineAccount(DEMO_ACCOUNT_ID);
  useCart.getState().clear();
}

/** Put the active demo shop back to its seeded state, everywhere. Shared by the demo guide and Settings. */
export async function resetDemoShop({ queryClient, refresh }: { queryClient: QueryClient; refresh: () => Promise<void> }): Promise<void> {
  await (await loadDemoControls()).reset();
  await clearDemoLocalState();
  queryClient.clear();
  await refresh();
}

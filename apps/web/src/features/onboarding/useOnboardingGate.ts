import { useQuery } from '@tanstack/react-query';
import { useSession } from '../../state/session';
import { isOnboardingDone, readFlag } from './progress';

export type OnboardingGate = 'loading' | 'needed' | 'done';

/**
 * Should `/` send this user into setup? Only live-mode owners who have not finished/skipped it and whose business
 * has no products or orders yet. A failed check never traps the owner: it resolves to `done`.
 */
export function useOnboardingGate(): OnboardingGate {
  const { api, me, mode, workspace } = useSession();
  const orgId = me?.organization?.id ?? null;
  const applies = mode === 'live' && me?.role === 'owner' && orgId !== null;
  const flag = applies && orgId ? readFlag(orgId) : null;
  const check = applies && flag === null;
  const storeId = workspace.storeId;
  const products = useQuery({ queryKey: ['onboarding-gate', 'products', orgId], enabled: check, queryFn: () => api.listAllProducts() });
  const orders = useQuery({ queryKey: ['onboarding-gate', 'orders', orgId, storeId], enabled: check && !!storeId, queryFn: () => api.listOrders({ storeId: storeId! }) });

  if (!applies || flag !== null) return 'done';
  if (products.isLoading || orders.isLoading) return 'loading';
  if (products.isError || orders.isError) return 'done';
  return isOnboardingDone({ flag, hasProducts: (products.data?.length ?? 0) > 0, hasOrders: (orders.data?.length ?? 0) > 0 }) ? 'done' : 'needed';
}

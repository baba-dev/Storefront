import { useQuery } from '@tanstack/react-query';
import { shopAdminApi } from '../../api/live';
import { useSession } from '../../state/session';

export const NEW_ORDERS_KEY = ['shop-new-count'] as const;

/**
 * Number of shop orders still in status "new", for the nav badge. Live mode and shop:manage only; the demo has no shop and never calls the API.
 * TanStack pauses interval refetching while the tab is hidden, so a background tab does not poll.
 */
export function useNewOnlineOrders(): { count: number; more: boolean } {
  const { mode, can, status } = useSession();
  const enabled = mode === 'live' && status === 'ready' && can('shop:manage');
  const q = useQuery({
    queryKey: NEW_ORDERS_KEY, enabled, refetchInterval: 60_000, refetchIntervalInBackground: false, retry: false,
    queryFn: () => shopAdminApi.listOrders({ status: 'new', limit: 100 }),
  });
  return { count: q.data?.data.length ?? 0, more: !!q.data?.page.cursor };
}

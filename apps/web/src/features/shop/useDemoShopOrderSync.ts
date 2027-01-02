import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useDemoShopOutlet } from './useDemoOutlet';
import { NEW_ORDERS_KEY } from './useNewOnlineOrders';

/**
 * In a demo outlet that has a shop, an order placed in the shop tab (or confirmed in another merchant tab) is reflected here without a reload:
 * the order screens and the nav badge refetch. The store is loaded lazily, so the register never pays for it outside the demo.
 */
export function useDemoShopOrderSync(): void {
  const slug = useDemoShopOutlet();
  const qc = useQueryClient();
  useEffect(() => {
    if (!slug) return;
    let stop = (): void => {};
    let cancelled = false;
    void import('../../lib/demo-shop-orders').then(({ subscribeDemoShopOrders }) => {
      if (cancelled) return;
      stop = subscribeDemoShopOrders(slug, () => {
        for (const queryKey of [['shop-orders'], ['shop-order'], [...NEW_ORDERS_KEY]]) void qc.invalidateQueries({ queryKey });
      });
    });
    return () => { cancelled = true; stop(); };
  }, [slug, qc]);
}

import type { OrderEstimate as Estimate } from '../pricing';
import { useShopConfig, useShopMoney } from '../shop-context';

/** Totals box. Everything here is an estimate; the server's total on the order page is the one that counts. */
export function OrderEstimateBox({ estimate, delivery, className = '' }: { estimate: Estimate; delivery: 'delivery' | 'pickup' | 'unknown'; className?: string }) {
  const money = useShopMoney();
  const config = useShopConfig();
  const free = config.freeDeliveryOverMinor;
  return (
    <div className={`shop-totals ${className}`}>
      <p className="shop-totals-tag">Estimate only. The final amount is confirmed when you place the order.</p>
      <dl>
        <div><dt>Items</dt><dd>{money(estimate.itemsMinor)}</dd></div>
        {estimate.taxMinor > 0 && <div className="shop-totals-sub"><dt>includes tax</dt><dd>{money(estimate.taxMinor)}</dd></div>}
        <div>
          <dt>{delivery === 'pickup' ? 'Pickup' : 'Delivery'}</dt>
          <dd>{delivery === 'pickup' ? 'Free' : estimate.deliveryFeeMinor === 0 ? 'Free' : money(estimate.deliveryFeeMinor)}</dd>
        </div>
        <div className="shop-totals-grand"><dt>Estimated total</dt><dd>{money(estimate.totalMinor)}</dd></div>
      </dl>
      {delivery !== 'pickup' && free !== null && config.deliveryFeeMinor > 0 && (
        <p className="shop-muted shop-totals-hint">{estimate.deliveryFeeMinor === 0 ? 'Free delivery applies.' : `Free delivery on orders of ${money(free)} or more.`}</p>
      )}
    </div>
  );
}

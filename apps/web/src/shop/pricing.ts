import { calculateLine } from '@storefront/domain';

export type TaxMode = 'inclusive' | 'exclusive';
export type LineEstimate = { subtotalMinor: number; taxMinor: number; totalMinor: number };

/**
 * Client-side estimate of one cart line, using the same domain function (and so the same rounding) as the server's
 * checkout pricing. It is only an estimate: the server recomputes everything and its total is authoritative.
 */
export function estimateLine(priceMinor: number, quantity: number, taxMode: TaxMode, taxRateBps: number): LineEstimate {
  const { subtotalMinor, taxMinor, totalMinor } = calculateLine({ variantId: 'estimate', quantity, unitPriceMinor: priceMinor, taxRateBps, taxMode });
  return { subtotalMinor, taxMinor, totalMinor };
}

export type OrderEstimate = { itemsMinor: number; taxMinor: number; deliveryFeeMinor: number; totalMinor: number };
type EstimateLineInput = { priceMinor: number; quantity: number; taxMode: TaxMode; taxRateBps: number };

/** Estimate for a whole cart, following the server's rules: line totals include tax, pickup and "free over" waive the fee. */
export function estimateOrder(
  lines: readonly EstimateLineInput[],
  config: { deliveryFeeMinor: number; freeDeliveryOverMinor: number | null },
  fulfilment: 'delivery' | 'pickup',
): OrderEstimate {
  let itemsMinor = 0, taxMinor = 0;
  for (const l of lines) {
    const e = estimateLine(l.priceMinor, l.quantity, l.taxMode, l.taxRateBps);
    itemsMinor += e.totalMinor; taxMinor += e.taxMinor;
  }
  const free = config.freeDeliveryOverMinor;
  const deliveryFeeMinor = fulfilment === 'pickup' || (free !== null && itemsMinor >= free) ? 0 : config.deliveryFeeMinor;
  return { itemsMinor, taxMinor, deliveryFeeMinor, totalMinor: itemsMinor + deliveryFeeMinor };
}

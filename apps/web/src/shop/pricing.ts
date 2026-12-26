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

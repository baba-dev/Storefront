import { describe, expect, it } from 'vitest';
import { estimateLine, estimateOrder } from './pricing';

describe('estimateLine', () => {
  it('adds tax on top for tax-exclusive prices', () => {
    expect(estimateLine(10000, 2, 'exclusive', 1800)).toEqual({ subtotalMinor: 20000, taxMinor: 3600, totalMinor: 23600 });
  });
  it('treats an inclusive price as already containing tax', () => {
    expect(estimateLine(11800, 1, 'inclusive', 1800)).toEqual({ subtotalMinor: 11800, taxMinor: 1800, totalMinor: 11800 });
  });
  it('charges no tax at 0 bps in either mode', () => {
    expect(estimateLine(2500, 3, 'exclusive', 0)).toEqual({ subtotalMinor: 7500, taxMinor: 0, totalMinor: 7500 });
    expect(estimateLine(2500, 3, 'inclusive', 0)).toEqual({ subtotalMinor: 7500, taxMinor: 0, totalMinor: 7500 });
  });
  it('rounds half up exactly like the server (domain calculateLine)', () => {
    // 999 * 5% = 49.95 -> 50 ; 10 * 5% = 0.5 -> 1
    expect(estimateLine(999, 1, 'exclusive', 500).taxMinor).toBe(50);
    expect(estimateLine(10, 1, 'exclusive', 500).taxMinor).toBe(1);
    // inclusive 105 at 5%: 105*500/10500 = 5
    expect(estimateLine(105, 1, 'inclusive', 500)).toEqual({ subtotalMinor: 105, taxMinor: 5, totalMinor: 105 });
  });
});

describe('estimateOrder', () => {
  const cfg = { deliveryFeeMinor: 5000, freeDeliveryOverMinor: 50000 as number | null };
  const lines = [{ priceMinor: 10000, quantity: 2, taxMode: 'exclusive' as const, taxRateBps: 1800 }, { priceMinor: 2500, quantity: 1, taxMode: 'inclusive' as const, taxRateBps: 0 }];
  it('sums tax-inclusive line totals and adds the delivery fee below the free threshold', () => {
    expect(estimateOrder(lines, cfg, 'delivery')).toEqual({ itemsMinor: 26100, taxMinor: 3600, deliveryFeeMinor: 5000, totalMinor: 31100 });
  });
  it('waives delivery at or over the threshold, for pickup, and when there is no fee', () => {
    expect(estimateOrder(lines, { ...cfg, freeDeliveryOverMinor: 26100 }, 'delivery').deliveryFeeMinor).toBe(0);
    expect(estimateOrder(lines, cfg, 'pickup').deliveryFeeMinor).toBe(0);
    expect(estimateOrder(lines, { ...cfg, freeDeliveryOverMinor: null }, 'delivery').deliveryFeeMinor).toBe(5000);
  });
});

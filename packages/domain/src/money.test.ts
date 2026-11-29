import { describe, expect, it } from 'vitest';
import { calculateCart, calculateLine } from './money';

describe('money invariants', () => {
  it('calculates integer minor-unit totals', () => {
    expect(calculateLine({ variantId: 'a', unitPriceMinor: 1000, quantity: 2, discountMinor: 100, taxRateBps: 1000 }))
      .toEqual({ subtotalMinor: 2000, discountMinor: 100, taxMinor: 190, totalMinor: 2090 });
  });
  it('rejects invalid quantities and discounts', () => {
    expect(() => calculateCart([{ variantId: 'a', quantity: -1, unitPriceMinor: 100 }])).toThrow();
    expect(() => calculateCart([{ variantId: 'a', quantity: 1, unitPriceMinor: 100, discountMinor: 101 }])).toThrow();
  });
  it('rejects unsafe totals', () => {
    expect(() => calculateCart([{ variantId: 'a', quantity: 2, unitPriceMinor: Number.MAX_SAFE_INTEGER }])).toThrow();
  });
});

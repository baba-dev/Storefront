import { describe, expect, it } from 'vitest';
import { allocateOrderDiscount, effectiveLineDiscounts, estimateTotals, orderDiscountMinor, type CartState } from './cart';

const line = (variantId: string, unitPriceMinor: number, quantity: number, discountMinor = 0, taxRateBps = 1800) =>
  ({ variantId, name: variantId, sku: variantId, unitPriceMinor, quantity, discountMinor, taxRateBps, trackStock: true });

describe('allocateOrderDiscount', () => {
  it('always sums exactly to the requested discount (largest remainder)', () => {
    const lines = [line('a', 333, 1), line('b', 333, 1), line('c', 334, 1)];
    for (const d of [1, 2, 7, 100, 333, 999, 1000]) {
      const out = allocateOrderDiscount(lines, d);
      expect(out.reduce((x, y) => x + y, 0)).toBe(Math.min(d, 1000));
      out.forEach((v, i) => expect(v).toBeLessThanOrEqual(lines[i]!.unitPriceMinor * lines[i]!.quantity));
    }
  });
  it('caps at what can be discounted and handles empty/zero', () => {
    expect(allocateOrderDiscount([line('a', 100, 1)], 500)).toEqual([100]);
    expect(allocateOrderDiscount([line('a', 100, 1)], 0)).toEqual([0]);
    expect(allocateOrderDiscount([], 10)).toEqual([]);
  });
  it('respects existing line discounts', () => {
    expect(allocateOrderDiscount([line('a', 100, 1, 90), line('b', 100, 1)], 50).reduce((a, b) => a + b, 0)).toBe(50);
  });
});

describe('cart estimates', () => {
  const state: CartState = { lines: [line('a', 10000, 2), line('b', 5000, 1, 500, 500)], orderDiscount: null, customer: null };
  it('uses integer minor units and domain tax maths', () => {
    const t = estimateTotals(state);
    expect(t).toEqual({ subtotalMinor: 25000, discountMinor: 500, taxMinor: 3600 + 225, totalMinor: 25000 - 500 + 3825 });
    for (const v of Object.values(t)) expect(Number.isInteger(v)).toBe(true);
  });
  it('applies percent and amount order discounts through per-line discounts', () => {
    const pct = { ...state, orderDiscount: { kind: 'percent', value: 10 } as const };
    expect(orderDiscountMinor(pct.lines, pct.orderDiscount)).toBe(Math.round(24500 * 0.1));
    expect(effectiveLineDiscounts(pct).reduce((a, b) => a + b, 0)).toBe(500 + 2450);
    const amt = { ...state, orderDiscount: { kind: 'amount', valueMinor: 999999 } as const };
    expect(estimateTotals(amt).totalMinor).toBe(0);
  });
  it('empty cart is zero', () => expect(estimateTotals({ lines: [], orderDiscount: null, customer: null }).totalMinor).toBe(0));
});

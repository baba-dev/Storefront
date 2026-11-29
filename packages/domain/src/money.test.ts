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
  it('rounds fractional paise to the nearest integer minor unit', () => {
    expect(calculateLine({variantId:'vat',quantity:1,unitPriceMinor:51,taxRateBps:1000}).taxMinor).toBe(5);
    expect(calculateLine({variantId:'vat',quantity:1,unitPriceMinor:55,taxRateBps:1000}).taxMinor).toBe(6);
  });
  it('calculates high minor-unit amounts exactly with integer math', () => {
    const priceMinor=900_719_925_474_099;
    const result=calculateLine({variantId:'big',quantity:1,unitPriceMinor:priceMinor,taxRateBps:1000});
    const expectedTax=Number((BigInt(priceMinor)*1000n+5000n)/10000n);
    expect(result.taxMinor).toBe(expectedTax);
    expect(result.totalMinor).toBe(priceMinor+expectedTax);
  });
  it('rejects unsafe totals', () => {
    expect(() => calculateCart([{ variantId: 'a', quantity: 2, unitPriceMinor: Number.MAX_SAFE_INTEGER }])).toThrow();
  });
});

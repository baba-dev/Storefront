import { describe, expect, it } from 'vitest';
import { calculateCart, calculateLine, fiscalYearCode, formatOrderNumber, roundCashMinor } from './money';

describe('money invariants', () => {
  it('prices weighted base units with fixed-point rounding',()=>{
    expect(calculateLine({variantId:'kg',quantity:750,priceBasisQuantity:1000,unitPriceMinor:20000})).toMatchObject({subtotalMinor:15000,totalMinor:15000});
    expect(calculateLine({variantId:'kg',quantity:1,priceBasisQuantity:1000,unitPriceMinor:155})).toMatchObject({subtotalMinor:0});
  });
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
  it('rounds cash half-up in integer minor units', () => {
    expect(roundCashMinor(10024, 50)).toBe(10000);
    expect(roundCashMinor(10025, 50)).toBe(10050);
    expect(roundCashMinor(10049, 100)).toBe(10000);
    expect(roundCashMinor(10050, 100)).toBe(10100);
    expect(roundCashMinor(10037, 0)).toBe(10037);
  });
  it('computes fiscal year codes and formatted order numbers', () => {
    const dec2026 = Math.floor(Date.UTC(2026, 11, 1, 10, 0, 0) / 1000);
    const feb2027 = Math.floor(Date.UTC(2027, 1, 15, 10, 0, 0) / 1000);
    const apr2027 = Math.floor(Date.UTC(2027, 3, 1, 0, 0, 0) / 1000);
    expect(fiscalYearCode(dec2026, 4, 'Asia/Kolkata')).toBe('FY2627');
    expect(fiscalYearCode(feb2027, 4, 'Asia/Kolkata')).toBe('FY2627');
    expect(fiscalYearCode(apr2027, 4, 'Asia/Kolkata')).toBe('FY2728');
    expect(fiscalYearCode(dec2026, 1, 'UTC')).toBe('FY2026');
    expect(formatOrderNumber('FY2627', 'Main 01', 42)).toBe('FY2627-MAIN01-000042');
  });
});

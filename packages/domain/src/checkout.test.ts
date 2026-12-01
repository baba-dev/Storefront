import { describe, expect, it } from 'vitest';
import { quoteSale, type SaleVariant } from './checkout';
const item: SaleVariant = { id:'sku-1',name:'Desk lamp',sku:'LAMP',priceMinor:10000,taxRateBps:1800,available:1,trackStock:true,currency:'INR' };
const catalog = new Map([[item.id,item]]);
describe('authoritative checkout quoting', () => {
  it('returns immutable line snapshots and cash change', () => {
    const quoted = quoteSale([{variantId:'sku-1',quantity:1}],catalog,{method:'cash',amountMinor:12000});
    expect(quoted.totals.totalMinor).toBe(11800);
    expect(quoted.lines[0]?.nameSnapshot).toBe('Desk lamp');
    expect(quoted.changeMinor).toBe(200);
  });
  it('rejects overselling, duplicate lines and noncash mismatch', () => {
    expect(() => quoteSale([{variantId:'sku-1',quantity:2}],catalog,{method:'cash',amountMinor:50000})).toThrow('INSUFFICIENT_STOCK');
    expect(() => quoteSale([{variantId:'sku-1',quantity:1},{variantId:'sku-1',quantity:1}],catalog,{method:'cash',amountMinor:50000})).toThrow('duplicate');
    expect(() => quoteSale([{variantId:'sku-1',quantity:1}],catalog,{method:'manual_upi',amountMinor:11900})).toThrow('NONCASH_TENDER_MISMATCH');
  });
  it('supports split tenders and cash rounding with exact drawer settlement', () => {
    const quoted = quoteSale(
      [{ variantId: 'sku-1', quantity: 1 }],
      catalog,
      [
        { method: 'manual_upi', amountMinor: 5000, reference: 'UTR12345' },
        { method: 'cash', amountMinor: 7000 },
      ],
      { cashRoundingMinor: 50 }
    );
    expect(quoted.totals.totalMinor).toBe(11800);
    expect(quoted.changeMinor).toBe(200);
    expect(quoted.appliedPayments).toEqual([
      { method: 'manual_upi', amountMinor: 5000, changeMinor: 0, reference: 'UTR12345' },
      { method: 'cash', amountMinor: 6800, changeMinor: 200, reference: null },
    ]);
  });
  it('applies cash rounding to remaining cash due', () => {
    const oddItem: SaleVariant = { ...item, priceMinor: 10037, taxRateBps: 0 };
    const map = new Map([[oddItem.id, oddItem]]);
    const quoted = quoteSale(
      [{ variantId: 'sku-1', quantity: 1 }],
      map,
      [{ method: 'cash', amountMinor: 10100 }],
      { cashRoundingMinor: 50 }
    );
    expect(quoted.roundingMinor).toBe(13);
    expect(quoted.totals.totalMinor).toBe(10050);
    expect(quoted.changeMinor).toBe(50);
    expect(quoted.appliedPayments[0]?.amountMinor).toBe(10050);
  });
});

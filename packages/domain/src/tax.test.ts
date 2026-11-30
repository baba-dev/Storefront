import {describe,it,expect} from 'vitest';
import {calculateLine} from './money';
import {quoteSale,type SaleVariant} from './checkout';
describe('tax-inclusive and tax-exclusive price interpretation',()=>{
 it('exclusive ₹100 at 18% totals ₹118',()=>{
  expect(calculateLine({variantId:'a',unitPriceMinor:10000,quantity:1,taxRateBps:1800,taxMode:'exclusive'}))
   .toEqual({subtotalMinor:10000,discountMinor:0,taxMinor:1800,totalMinor:11800});
 });
 it('inclusive ₹118 at 18% extracts ₹18, leaving ₹100 taxable',()=>{
  expect(calculateLine({variantId:'a',unitPriceMinor:11800,quantity:1,taxRateBps:1800,taxMode:'inclusive'}))
   .toEqual({subtotalMinor:11800,discountMinor:0,taxMinor:1800,totalMinor:11800});
 });
 it('discount is applied before extracting inclusive tax',()=>{
  expect(calculateLine({variantId:'a',unitPriceMinor:11800,quantity:1,discountMinor:5900,taxRateBps:1800,taxMode:'inclusive'}))
   .toEqual({subtotalMinor:11800,discountMinor:5900,taxMinor:900,totalMinor:5900});
 });
 it('rounds half-up at one minor unit and rejects unsafe totals',()=>{
  expect(calculateLine({variantId:'a',unitPriceMinor:3,quantity:1,taxRateBps:10000,taxMode:'inclusive'}).taxMinor).toBe(2);
  expect(()=>calculateLine({variantId:'a',unitPriceMinor:Number.MAX_SAFE_INTEGER,quantity:2,taxRateBps:1800,taxMode:'inclusive'})).toThrow();
 });
 it('quotes a mixed-mode basket and keeps immutable line tax mode and taxable amount',()=>{
  const items=new Map<string,SaleVariant>([
   ['exclusive',{id:'exclusive',name:'One',sku:null,priceMinor:10000,taxRateBps:1800,taxMode:'exclusive',currency:'INR',available:1,trackStock:true}],
   ['inclusive',{id:'inclusive',name:'Two',sku:null,priceMinor:11800,taxRateBps:1800,taxMode:'inclusive',currency:'INR',available:1,trackStock:true}],
  ]);
  const result=quoteSale([{variantId:'exclusive',quantity:1},{variantId:'inclusive',quantity:1}],items,
   {method:'cash',amountMinor:23600});
  expect(result.totals).toEqual({subtotalMinor:21800,discountMinor:0,taxMinor:3600,totalMinor:23600});
  expect(result.lines.map(l=>[l.taxMode,l.taxableMinor])).toEqual([['exclusive',10000],['inclusive',10000]]);
 });
});

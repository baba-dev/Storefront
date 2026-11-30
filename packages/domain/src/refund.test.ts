import {describe,it,expect} from 'vitest';
import {allocateRefundLine,prorateCumulativeMinor} from './refund';
describe('exact cumulative minor-unit refunds',()=>{
 it('allocates 100 minor units across three 1-unit partial refunds without drift',()=>{
  const orig={quantity:3,totalMinor:100,taxMinor:18};
  const parts=[0,1,2].map(i=>allocateRefundLine(orig,i,1));
  expect(parts.map(x=>x.amountMinor)).toEqual([33,34,33]);
  expect(parts.reduce((a,x)=>a+x.amountMinor,0)).toBe(100);
  expect(parts.reduce((a,x)=>a+x.taxMinor,0)).toBe(18);
 });
 it('handles large safe integer amounts with BigInt intermediate multiplication',()=>{
  const big=Number.MAX_SAFE_INTEGER-2;
  expect(prorateCumulativeMinor(big,3,3)).toBe(big);
  expect(prorateCumulativeMinor(big,3,1)+allocateRefundLine({quantity:3,totalMinor:big,taxMinor:0},1,2).amountMinor).toBe(big);
 });
 it('rejects invalid quantities and money',()=>{
  expect(()=>allocateRefundLine({quantity:1,totalMinor:10,taxMinor:0},1,1)).toThrow('REFUND_QUANTITY_EXCEEDED');
  expect(()=>prorateCumulativeMinor(-1,1,1)).toThrow();
  expect(()=>prorateCumulativeMinor(100,3,4)).toThrow();
 });
});

import {describe,it,expect} from 'vitest';
import {allocateRefundLine,prorateCumulativeMinor,refundPayableAmount,allocateOriginalTenderRefund} from './refund';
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

describe('refund payout allocation',()=>{
 it('settles exact paid total including both directions of cash rounding',()=>{
  expect(refundPayableAmount(101,100,0,true)).toBe(100);
  expect(refundPayableAmount(99,100,0,true)).toBe(100);
  expect(refundPayableAmount(50,99,50,false)).toBe(49);
  expect(()=>refundPayableAmount(10,100,101,true)).toThrow('REFUND_HISTORY_EXCEEDS_PAYMENT');
 });
 it('allocates original methods without exceeding their remaining balances',()=>{
  const paid=[{method:'cash' as const,amountMinor:2000},{method:'external_card' as const,amountMinor:3000}];
  const first=allocateOriginalTenderRefund(2500,paid,[]);
  expect(first).toEqual([{method:'cash',amountMinor:1000},{method:'external_card',amountMinor:1500}]);
  expect(allocateOriginalTenderRefund(2500,paid,first)).toEqual(first);
  expect(allocateOriginalTenderRefund(0,paid,first)).toEqual([]);
  expect(()=>allocateOriginalTenderRefund(2501,paid,first)).toThrow('REFUND_TENDER_CAPACITY');
 });
 it('uses exact integer allocation with large amounts',()=>{
  const paid=[{method:'cash' as const,amountMinor:Number.MAX_SAFE_INTEGER-1},{method:'manual_upi' as const,amountMinor:1}];
  expect(allocateOriginalTenderRefund(Number.MAX_SAFE_INTEGER,paid,[])).toEqual(paid);
 });
});

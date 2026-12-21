import {describe,expect,it} from 'vitest';
import {calculateCustomerRewards,calculateRewardReturn} from './rewards';

const rules={enabled:true,pointsPerMajorUnit:2,redeemValueMinorPerPoint:10,minRedeemPoints:1};
const item={variantId:'a',unitPriceMinor:1100,quantity:1,taxRateBps:1000,discountMinor:100};
const base={lines:[item],rules,currency:'INR',redeemPoints:10,pointsBalance:100,applyCreditMinor:200,creditBalanceMinor:500,provisional:false};

describe('loyalty and store credit calculations',()=>{
 it('applies loyalty before exclusive tax and credit after tax, without earning on either',()=>{
  const result=calculateCustomerRewards(base);
  expect(result.totals).toEqual({subtotalMinor:1100,discountMinor:200,taxMinor:90,totalMinor:990});
  expect(result.earnedPoints).toBe(14);
  expect(result.payableBeforeCashRoundingMinor).toBe(790);
  expect(item.discountMinor).toBe(100);
 });
 it('handles inclusive tax, weighted prices and fully credit-funded orders',()=>{
  const lines=[{...item,unitPriceMinor:2400,quantity:500,priceBasisQuantity:1000,discountMinor:0,taxMode:'inclusive' as const}];
  const quote=calculateCustomerRewards({...base,lines});
  expect(quote.totals).toMatchObject({taxMinor:100,totalMinor:1100});
  expect(quote.earnedPoints).toBe(16);
  expect(calculateCustomerRewards({...base,lines,creditBalanceMinor:1100,applyCreditMinor:1100})).toMatchObject({
   earnedPoints:0,payableBeforeCashRoundingMinor:0,
  });
 });
 it.each([['JPY',2198],['INR',21],['OMR',2]] as const)('floors once at the order level for %s',(currency,expected)=>{
  const lines=[549,550].map((unitPriceMinor,i)=>({variantId:String(i),unitPriceMinor,quantity:1}));
  expect(calculateCustomerRewards({...base,lines,currency,redeemPoints:0,applyCreditMinor:0}).earnedPoints).toBe(expected);
 });
 it('caps at whole points and rejects a cap below the minimum',()=>{
  const limited={...base,lines:[{...item,unitPriceMinor:135}],applyCreditMinor:0};
  expect(calculateCustomerRewards(limited)).toMatchObject({redeemedPoints:3,redemptionDiscountMinor:30});
  expect(()=>calculateCustomerRewards({...limited,rules:{...rules,minRedeemPoints:4}})).toThrow('BELOW_REDEMPTION_MINIMUM');
 });
 it('does not earn or spend during provisional operation',()=>{
  const offline={...base,provisional:true};
  expect(()=>calculateCustomerRewards(offline)).toThrow('OFFLINE_REDEMPTION');
  expect(()=>calculateCustomerRewards({...offline,redeemPoints:0})).toThrow('OFFLINE_REDEMPTION');
  expect(calculateCustomerRewards({...offline,redeemPoints:0,applyCreditMinor:0}).earnedPoints).toBe(0);
 });
 it('checks disabled rules, invalid balances, excessive credit and unsafe arithmetic',()=>{
  expect(()=>calculateCustomerRewards({...base,rules:{...rules,enabled:false}})).toThrow('LOYALTY_DISABLED');
  expect(()=>calculateCustomerRewards({...base,pointsBalance:9})).toThrow('INSUFFICIENT_POINTS');
  expect(()=>calculateCustomerRewards({...base,creditBalanceMinor:199})).toThrow('INSUFFICIENT_STORE_CREDIT');
  expect(()=>calculateCustomerRewards({...base,creditBalanceMinor:1100,applyCreditMinor:991})).toThrow('CREDIT_EXCEEDS_PAYABLE');
  expect(()=>calculateCustomerRewards({...base,redeemPoints:-1})).toThrow('INVALID_POINTS');
  expect(()=>calculateCustomerRewards({...base,rules:{...rules,pointsPerMajorUnit:Number.MAX_SAFE_INTEGER}})).toThrow('POINTS_OVERFLOW');
 });
 it('conserves allocations across input permutations and uneven values',()=>{
  for(let count=1;count<=50;count++){
   const lines=Array.from({length:count},(_,i)=>({...item,variantId:String(i),quantity:1+i%3,unitPriceMinor:100+i%5}));
   const request={...base,lines,applyCreditMinor:0,redeemPoints:count===1?0:1,rules:{...rules,redeemValueMinorPerPoint:1}};
   const q=calculateCustomerRewards(request);
   const reversed=calculateCustomerRewards({...request,lines:[...lines].reverse()});
   expect(q.lines).toEqual([...reversed.lines].reverse());
   for(const [key,total] of [['loyaltyDiscountMinor',q.redemptionDiscountMinor],['earnedPoints',q.earnedPoints],['redeemedPoints',q.redeemedPoints]] as const){
    expect(q.lines.reduce((sum,line)=>sum+line[key],0)).toBe(total);
   }
   expect(q.lines[0]!.loyaltyDiscountMinor).toBe(0);
  }
 });
});

describe('reward returns',()=>{
 it('restores redeemed points and records uncollectible earnings without a negative balance',()=>{
  const result=calculateRewardReturn([{quantity:2,returning:2,returnedBefore:0,earnedPoints:18,redeemedPoints:3}],2);
  expect(result).toEqual({restoredPoints:3,reversedPoints:5,shortfallPoints:13,balanceAfter:0});
 });
 it('all partial return sizes add up to the exact original allocations',()=>{
  for(let qty=1;qty<=51;qty++){
   let restored=0,reversed=0;
   for(let i=0;i<qty;i++){
    const r=calculateRewardReturn([{quantity:qty,returning:1,returnedBefore:i,earnedPoints:23,redeemedPoints:11}],100);
    restored+=r.restoredPoints;
    reversed+=r.reversedPoints;
   }
   expect([restored,reversed]).toEqual([11,23]);
  }
 });
 it('rejects excess quantity and invalid balances',()=>{
  const line={quantity:2,returning:2,returnedBefore:1,earnedPoints:18,redeemedPoints:3};
  expect(()=>calculateRewardReturn([line],0)).toThrow();
  expect(()=>calculateRewardReturn([line],-1)).toThrow('INVALID_POINTS_BALANCE');
 });
});

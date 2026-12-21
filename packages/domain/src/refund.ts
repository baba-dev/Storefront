/**
 * Return allocation in integer minor units, based on the immutable ORIGINAL sale.
 * A cumulative half-up allocation ensures partial refunds add up to the exact original total.
 */
export function prorateCumulativeMinor(totalMinor:number, soldQuantity:number, returnedQuantity:number):number {
 if(!Number.isSafeInteger(totalMinor)||totalMinor<0)throw new RangeError('invalid original minor amount');
 if(!Number.isSafeInteger(soldQuantity)||soldQuantity<=0)throw new RangeError('invalid original quantity');
 if(!Number.isSafeInteger(returnedQuantity)||returnedQuantity<0||returnedQuantity>soldQuantity)
  throw new RangeError('invalid returned quantity');
 const numerator=BigInt(totalMinor)*BigInt(returnedQuantity);
 const denominator=BigInt(soldQuantity);
 const result=(numerator+denominator/2n)/denominator;
 if(result>BigInt(Number.MAX_SAFE_INTEGER))throw new RangeError('refund overflow');
 return Number(result);
}
export function allocateRefundLine(
 original:{quantity:number;totalMinor:number;taxMinor:number},returnedBefore:number,returnQuantity:number
):{amountMinor:number;taxMinor:number}{
 if(!Number.isSafeInteger(returnQuantity)||returnQuantity<=0||!Number.isSafeInteger(returnedBefore)||returnedBefore<0||
 returnedBefore+returnQuantity>original.quantity)throw new RangeError('REFUND_QUANTITY_EXCEEDED');
 const first=returnedBefore+returnQuantity;
 return {
  amountMinor:prorateCumulativeMinor(original.totalMinor,original.quantity,first)-
    prorateCumulativeMinor(original.totalMinor,original.quantity,returnedBefore),
  taxMinor:prorateCumulativeMinor(original.taxMinor,original.quantity,first)-
    prorateCumulativeMinor(original.taxMinor,original.quantity,returnedBefore),
 };
}

export type RefundTenderMethod='cash'|'external_card'|'manual_upi'|'store_credit';
export type RefundPayout={method:RefundTenderMethod;amountMinor:number};
export function refundPayableAmount(rawMinor:number,paidMinor:number,alreadyRefundedMinor:number,fullyReturned:boolean):number{
 for(const n of [rawMinor,paidMinor,alreadyRefundedMinor])if(!Number.isSafeInteger(n)||n<0)throw RangeError('invalid refund amount');
 if(alreadyRefundedMinor>paidMinor)throw RangeError('REFUND_HISTORY_EXCEEDS_PAYMENT');
 const remaining=paidMinor-alreadyRefundedMinor;
 return fullyReturned?remaining:Math.min(rawMinor,remaining);
}
/** Allocate against original payment methods, never above each remaining tender balance. */
export function allocateOriginalTenderRefund(amountMinor:number,paid:readonly RefundPayout[],refunded:readonly RefundPayout[]):RefundPayout[]{
 if(!Number.isSafeInteger(amountMinor)||amountMinor<0)throw RangeError('invalid refund amount');
 const methods:RefundTenderMethod[]=['cash','external_card','manual_upi','store_credit'];
 for(const p of [...paid,...refunded])if(!methods.includes(p.method)||!Number.isSafeInteger(p.amountMinor)||p.amountMinor<0)throw RangeError('invalid tender balance');
 const available=methods.map(method=>({method,capacity:paid.filter(p=>p.method===method).reduce((s,p)=>s+BigInt(p.amountMinor),0n)-refunded.filter(p=>p.method===method).reduce((s,p)=>s+BigInt(p.amountMinor),0n)})).map(p=>({...p,capacity:p.capacity>0n?p.capacity:0n}));
 const total=available.reduce((s,p)=>s+p.capacity,0n),target=BigInt(amountMinor);
 if(target>total)throw RangeError('REFUND_TENDER_CAPACITY');
 if(!target)return [];
 const parts=available.map(p=>({...p,amount:target*p.capacity/total,remainder:target*p.capacity%total}));
 let left=target-parts.reduce((s,p)=>s+p.amount,0n);
 for(const p of [...parts].sort((a,b)=>a.remainder>b.remainder?-1:a.remainder<b.remainder?1:0)){
  if(left>0n&&p.amount<p.capacity){p.amount++;left--;}
 }
 if(left!==0n)throw RangeError('REFUND_ALLOCATION_FAILED');
 return parts.filter(p=>p.amount>0n).map(p=>({method:p.method,amountMinor:Number(p.amount)}));
}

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

import {expect,test} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,post,get,checkoutPayload} from './support';
test('exchange commits linked sale and refund exactly once and rolls back stale or fenced attempts',async({request})=>{
 const m=await registerMerchant(request,'Atomic Exchange'),orig=await createStockedVariant(request,m,2),next=await createStockedVariant(request,m,2),shift=await openRegister(request,m,0);
 const sold=checkoutPayload(shift,orig,2),sale=await post<{data:{id:string}}>(request,'/checkout',sold,m,201,sold.idempotencyKey),path='/orders/'+sale.data.id;
 const order=await get<{data:{items:Array<{id:string}>}}>(request,path),items=[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}];
 const q=await post<{data:{amountMinor:number;payouts:unknown[]}}>(request,path+'/return-quote',{items},m,200);
 const key=crypto.randomUUID(),lines=[{variantId:next,quantity:1}],quote=await post<{data:{quoteToken:string;totalMinor:number}}>(request,'/checkout/quote',{idempotencyKey:key,registerSessionId:shift,lines},m,200);
 const body={idempotencyKey:key,items,reason:'Size exchange',expectedRefundMinor:q.data.amountMinor,expectedPayouts:q.data.payouts,settlementConfirmed:true,replacement:{idempotencyKey:key,registerSessionId:shift,lines,quoteToken:quote.data.quoteToken,expectedPayableMinor:quote.data.totalMinor,tender:{method:'cash',amountMinor:quote.data.totalMinor}}};
 await post(request,path+'/exchanges',{...body,expectedRefundMinor:q.data.amountMinor+1},m,409,key);
 expect((await get<{data:{orderCount:number;refundedMinor:number}}>(request,'/reports/summary')).data).toMatchObject({orderCount:1,refundedMinor:0});
 type E={data:{id:string;replacement:{id:string;orderNumber:string};refund:{id:string};cashNetMinor:number}};
 const a=await post<E>(request,path+'/exchanges',body,m,201,key),b=await post<E>(request,path+'/exchanges',body,m,200,key);
 expect(a.data).toEqual(b.data);expect(a.data.cashNetMinor).toBe(0);expect(a.data.replacement.orderNumber).not.toBe('');
 expect((await get<{data:unknown[]}>(request,path+'/exchanges')).data).toHaveLength(1);
 expect((await get<{data:unknown[]}>(request,'/orders/'+a.data.replacement.id+'/exchanges')).data).toHaveLength(1);
 expect((await get<{data:{orderCount:number;refundedMinor:number}}>(request,'/reports/summary')).data).toMatchObject({orderCount:2,refundedMinor:2500});
 expect((await get<{data:{expectedCashMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data.expectedCashMinor).toBe(5000);
 const key2=crypto.randomUUID(),q2=await post<{data:{quoteToken:string;totalMinor:number}}>(request,'/checkout/quote',{idempotencyKey:key2,registerSessionId:shift,lines},m,200);
 const second={...body,idempotencyKey:key2,replacement:{...body.replacement,idempotencyKey:key2,quoteToken:q2.data.quoteToken}};
 await post(request,path+'/exchange-reviews',{idempotencyKey:key2,resolution:'settlement_not_made',note:'Verified with operator that settlement was not made.'},m,201,key2);
 await post(request,path+'/exchanges',second,m,409,key2);
 expect((await get<{data:{orderCount:number;refundedMinor:number}}>(request,'/reports/summary')).data).toMatchObject({orderCount:2,refundedMinor:2500});
});

test('cash drawer rejection rolls back the replacement sale, refund and inventory together',async({request})=>{
 const m=await registerMerchant(request,'Exchange Batch Rollback'),orig=await createStockedVariant(request,m,1),next=await createStockedVariant(request,m,1),old=await openRegister(request,m,0);
 const sold=checkoutPayload(old,orig),sale=await post<{data:{id:string}}>(request,'/checkout',sold,m,201,sold.idempotencyKey);
 const closeKey=crypto.randomUUID();await post(request,'/register-sessions/'+old+'/close',{closingCashMinor:2500,idempotencyKey:closeKey},m,200,closeKey);
 const shift=await openRegister(request,m,0),path='/orders/'+sale.data.id,order=await get<{data:{items:{id:string}[]}}>(request,path);
 const items=[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}],refund=await post<{data:{amountMinor:number;payouts:unknown[]}}>(request,path+'/return-quote',{items},m,200);
 const key=crypto.randomUUID(),lines=[{variantId:next,quantity:1}],quote=await post<{data:{quoteToken:string;totalMinor:number}}>(request,'/checkout/quote',{idempotencyKey:key,registerSessionId:shift,lines},m,200);
 const body={idempotencyKey:key,items,reason:'Return for replacement',expectedRefundMinor:refund.data.amountMinor,expectedPayouts:refund.data.payouts,settlementConfirmed:true,externalSettlementAttested:true,replacement:{idempotencyKey:key,registerSessionId:shift,lines,quoteToken:quote.data.quoteToken,expectedPayableMinor:quote.data.totalMinor,tender:{method:'external_card',amountMinor:quote.data.totalMinor,attestedByCashier:true}}};
 await post(request,path+'/exchanges',body,m,409,key);
 expect((await get<{data:{orderCount:number;refundedMinor:number}}>(request,'/reports/summary')).data).toMatchObject({orderCount:1,refundedMinor:0});
 const inventory=(await get<{data:{variantId:string;quantity:number}[]}>(request,'/inventory?storeId='+m.storeId)).data;
 expect(inventory.find(x=>x.variantId===orig)?.quantity).toBe(0);expect(inventory.find(x=>x.variantId===next)?.quantity).toBe(1);
 expect((await get<{data:unknown[]}>(request,path+'/exchanges')).data).toHaveLength(0);
});

import {expect,test} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,post,get} from './support';
test('split refunds allocate exact original tender balances and cash drawer, with same-key recovery',async({request})=>{
 const m=await registerMerchant(request,'Original Tender Refund'),v=await createStockedVariant(request,m,2),shift=await openRegister(request,m,0);
 const saleKey=crypto.randomUUID(),sale=await post<{data:{id:string}}>(request,'/checkout',{registerSessionId:shift,idempotencyKey:saleKey,lines:[{variantId:v,quantity:2}],tenders:[{method:'cash',amountMinor:2000},{method:'external_card',amountMinor:3000,attestedByCashier:true}]},m,201,saleKey);
 const path='/orders/'+sale.data.id,order=await get<{data:{items:Array<{id:string}>}}>(request,path);
 const items=[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}];
 type Q={data:{amountMinor:number;payouts:Array<{method:string;amountMinor:number}>}};
 const quote=await post<Q>(request,path+'/return-quote',{items},m,200);
 expect(quote.data).toMatchObject({amountMinor:2500,payouts:[{method:'cash',amountMinor:1000},{method:'external_card',amountMinor:1500}]});
 const key=crypto.randomUUID(),body={idempotencyKey:key,method:'original',registerSessionId:shift,reason:'Split tender return',attestedByCashier:true,expectedRefundMinor:quote.data.amountMinor,expectedPayouts:quote.data.payouts,items};
 const wrong=await post<{error:{code:string}}>(request,path+'/returns',{...body,expectedRefundMinor:2501},m,409,key);expect(wrong.error.code).toBe('REFUND_QUOTE_CHANGED');
 const a=await post<Q>(request,path+'/returns',body,m,201,key),b=await post<Q>(request,path+'/returns',body,m,200,key);expect(a.data).toEqual(b.data);
 expect((await get<{data:{expectedCashMinor:number;cashRefundMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data).toMatchObject({expectedCashMinor:1000,cashRefundMinor:1000});
 const remaining=await post<Q>(request,path+'/return-quote',{items},m,200);expect(remaining.data.payouts).toEqual(quote.data.payouts);
 const key2=crypto.randomUUID();await post(request,path+'/returns',{...body,idempotencyKey:key2,expectedRefundMinor:remaining.data.amountMinor,expectedPayouts:remaining.data.payouts},m,201,key2);
 expect((await get<{data:{expectedCashMinor:number;cashRefundMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data).toMatchObject({expectedCashMinor:0,cashRefundMinor:2000});
 expect((await get<{data:{refundedMinor:number}}>(request,'/reports/summary')).data.refundedMinor).toBe(5000);
});

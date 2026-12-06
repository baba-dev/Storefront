import {expect,test} from '@playwright/test';
import {get,post,registerMerchant,createStockedVariant,openRegister,checkoutPayload} from './support';

 test('manager review fences unresolved refund; no payout, stock movement or ledger write',async({request})=>{
  const m=await registerMerchant(request,'Refund Review');const v=await createStockedVariant(request,m,1),shift=await openRegister(request,m);
  const saleBody=checkoutPayload(shift,v),sale=await post<{data:{id:string}}>(request,'/checkout',saleBody,m,201,saleBody.idempotencyKey);
  const order=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sale.data.id);
  const key=crypto.randomUUID(),review={idempotencyKey:key,resolution:'payout_not_made',note:'Confirmed no cash payout was made at the register.'};
  const path='/orders/'+sale.data.id;
  const recorded=await post<{data:{id:string}}>(request,path+'/return-reviews',review,m,201,key);
  const replay=await post<{data:{id:string;alreadyReviewed:boolean}}>(request,path+'/return-reviews',review,m,200,key);
  expect(replay.data).toMatchObject({id:recorded.data.id,alreadyReviewed:true});
  const late=await post<{error:{code:string}}>(request,path+'/returns',{idempotencyKey:key,registerSessionId:shift,method:'cash',reason:'Late refund replay',items:[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}]},m,409,key);
  expect(late.error.code).toBe('REFUND_ALREADY_REVIEWED');
  expect((await get<{data:{refundedMinor:number}}>(request,'/reports/summary')).data.refundedMinor).toBe(0);
  expect((await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+m.storeId)).data.find(x=>x.variantId===v)?.quantity).toBe(0);
  const acceptedKey=crypto.randomUUID();await post(request,path+'/returns',{idempotencyKey:acceptedKey,registerSessionId:shift,method:'cash',reason:'Authorized separate refund',items:[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}]},m,201,acceptedKey);
  const denied=await post<{error:{code:string}}>(request,path+'/return-reviews',{...review,idempotencyKey:acceptedKey},m,409,acceptedKey);expect(denied.error.code).toBe('REFUND_ALREADY_RECORDED');
 });

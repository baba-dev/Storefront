import {expect,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

/** Never mocks the API, D1, email authentication or state-changing operations. */
test.describe('P0 financial ledger integrity · real Worker',()=>{
 test('refund replay is exactly once; partial amounts and tax sum to original',async({request})=>{
  const m=await registerMerchant(request,'Replay Refund');
  const v=await createStockedVariant(request,m,3),shift=await openRegister(request,m);
  const checkout=checkoutPayload(shift,v,3);
  const sale=await post<{data:{id:string}}>(request,'/checkout',checkout,m,201,checkout.idempotencyKey);
  const detail=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sale.data.id);
  const orderItemId=detail.data.items[0]!.id;
  const firstKey=crypto.randomUUID();
  const first={idempotencyKey:firstKey,registerSessionId:shift,method:'cash',reason:'Partial refund one',
   items:[{orderItemId,quantity:1,restock:true}]};
  const one=await post<{data:{id:string;amountMinor:number}}>(request,'/orders/'+sale.data.id+'/returns',first,m,201,firstKey);
  expect(one.data.amountMinor).toBe(2500);
  const replay=await post<{data:{id:string;amountMinor:number}}>(request,'/orders/'+sale.data.id+'/returns',first,m,200,firstKey);
  expect(replay.data.id).toBe(one.data.id);
  const changed=await post<{error:{code:string}}>(request,'/orders/'+sale.data.id+'/returns',
   {...first,reason:'Changed payload'},m,409,firstKey);
  expect(changed.error.code).toBe('DUPLICATE_IDEMPOTENCY_CONFLICT');
  const secondKey=crypto.randomUUID();
  const second=await post<{data:{amountMinor:number}}>(request,'/orders/'+sale.data.id+'/returns',
   {...first,idempotencyKey:secondKey,reason:'Remaining units',items:[{orderItemId,quantity:2,restock:true}]},m,201,secondKey);
  expect(one.data.amountMinor+second.data.amountMinor).toBe(7500);
  const after=await get<{data:{status:string;items:Array<{returnedQuantity:number}>}}>(request,'/orders/'+sale.data.id);
  expect(after.data.status).toBe('returned');
  expect(after.data.items[0]!.returnedQuantity).toBe(3);
  const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+m.storeId);
  expect(stock.data.find(x=>x.variantId===v)?.quantity).toBe(3);
  const summary=await get<{data:{orderCount:number;grossSalesMinor:number;refundedMinor:number;netSalesMinor:number}}>(request,'/reports/summary');
  expect(summary.data).toMatchObject({orderCount:1,grossSalesMinor:7500,refundedMinor:7500,netSalesMinor:0});
 });
 test('two partial refund requests racing over remaining quantity commit at most one',async({request})=>{
  const m=await registerMerchant(request,'Concurrent Refund');
  const v=await createStockedVariant(request,m,3),shift=await openRegister(request,m);
  const payload=checkoutPayload(shift,v,3);
  const sale=await post<{data:{id:string}}>(request,'/checkout',payload,m,201,payload.idempotencyKey);
  const detail=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sale.data.id);
  const send=async()=>{
   const key=crypto.randomUUID();
   return request.post('/api/v1/orders/'+sale.data.id+'/returns',{
    data:{idempotencyKey:key,registerSessionId:shift,method:'cash',reason:'Simultaneous return',
      items:[{orderItemId:detail.data.items[0]!.id,quantity:2,restock:true}]},
    headers:{'x-csrf-token':m.csrfToken,'idempotency-key':key}
   });
  };
  const [a,b]=await Promise.all([send(),send()]);
  expect([a.status(),b.status()].sort()).toEqual([201,409]);
  const summary=await get<{data:{refundedMinor:number}}>(request,'/reports/summary');
  expect(summary.data.refundedMinor).toBe(5000);
  const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+m.storeId);
  expect(stock.data.find(x=>x.variantId===v)?.quantity).toBe(2);
 });
 test('closing shift races a cash movement without post-close mutation',async({request})=>{
  const m=await registerMerchant(request,'Shift Race');
  const shift=await openRegister(request,m,10000);
  const movementKey=crypto.randomUUID();
  const move=request.post('/api/v1/register-sessions/'+shift+'/cash-movements',{
   data:{idempotencyKey:movementKey,amountMinor:1000,reason:'Petty cash float addition'},
   headers:{'x-csrf-token':m.csrfToken,'idempotency-key':movementKey}
  });
  const close=request.post('/api/v1/register-sessions/'+shift+'/close',{
   data:{closingCashMinor:10000},headers:{'x-csrf-token':m.csrfToken}
  });
  const [mv,cl]=await Promise.all([move,close]);
  expect(cl.status()).toBe(200);
  expect([201,409]).toContain(mv.status());
  const before=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(request,'/register-sessions/'+shift+'/summary');
  expect(before.data.expectedCashMinor).toBe(mv.status()===201?11000:10000);
  expect(before.data.cashDifferenceMinor).toBe(10000-before.data.expectedCashMinor);
  const lateKey=crypto.randomUUID();
  const late=await post<{error:{code:string}}>(request,'/register-sessions/'+shift+'/cash-movements',
   {idempotencyKey:lateKey,amountMinor:1200,reason:'Should not be recorded'},m,409,lateKey);
  expect(late.error.code).toBe('SESSION_CLOSED');
  const after=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(request,'/register-sessions/'+shift+'/summary');
  expect(after.data).toMatchObject(before.data);
 });
 test('later cash refund uses a new active shift; old closing snapshot remains immutable',async({request})=>{
  const m=await registerMerchant(request,'Old Shift');
  const v=await createStockedVariant(request,m,1);
  const oldShift=await openRegister(request,m);
  const saleReq=checkoutPayload(oldShift,v);
  const sold=await post<{data:{id:string}}>(request,'/checkout',saleReq,m,201,saleReq.idempotencyKey);
  await post(request,'/register-sessions/'+oldShift+'/close',{closingCashMinor:12500},m,200);
  const old=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(request,'/register-sessions/'+oldShift+'/summary');
  expect(old.data).toMatchObject({expectedCashMinor:12500,cashDifferenceMinor:0});
  const nextShift=await openRegister(request,m,5000);
  const detail=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sold.data.id);
  const key=crypto.randomUUID();
  await post(request,'/orders/'+sold.data.id+'/returns',{
   idempotencyKey:key,registerSessionId:nextShift,method:'cash',reason:'Returned after prior shift close',
   items:[{orderItemId:detail.data.items[0]!.id,quantity:1,restock:true}]
  },m,201,key);
  const oldAfter=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(request,'/register-sessions/'+oldShift+'/summary');
  const newSummary=await get<{data:{expectedCashMinor:number}}>(request,'/register-sessions/'+nextShift+'/summary');
  expect(oldAfter.data).toMatchObject(old.data);
  expect(newSummary.data.expectedCashMinor).toBe(2500);
 });
 test('manual card and UPI receipts disclose cashier attestation, never provider verification',async({request})=>{
  const m=await registerMerchant(request,'Manual Tender');
  const v=await createStockedVariant(request,m,2),shift=await openRegister(request,m);
  for(const method of ['external_card','manual_upi'] as const){
   const idempotencyKey=crypto.randomUUID();
   const rejectedKey=crypto.randomUUID();
   const unconfirmed=await post<{error:{code:string}}>(request,'/checkout',{
    registerSessionId:shift,idempotencyKey:rejectedKey,
    lines:[{variantId:v,quantity:1}],tender:{method,amountMinor:2500}
   },m,422,rejectedKey);
   expect(unconfirmed.error.code).toBe('ATTESTATION_REQUIRED');
   const sale=await post<{data:{id:string;paymentVerification:string}}>(request,'/checkout',{
    registerSessionId:shift,idempotencyKey,lines:[{variantId:v,quantity:1}],tender:{method,amountMinor:2500,attestedByCashier:true}
   },m,201,idempotencyKey);
   expect(sale.data.paymentVerification).toBe('cashier_attested');
   const detail=await get<{data:{payments:Array<{method:string;status:string;verification:string;attestedByUserId:string}>}}>(request,'/orders/'+sale.data.id);
   expect(detail.data.payments[0]).toMatchObject({method,status:'confirmed_manual',verification:'cashier_attested',attestedByUserId:m.id});
   const order=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sale.data.id);
   const itemId=order.data.items[0]!.id;
   const deniedKey=crypto.randomUUID();
   const denied=await post<{error:{code:string}}>(request,'/orders/'+sale.data.id+'/returns',{
    idempotencyKey:deniedKey,reason:'External manual refund test',method,
    items:[{orderItemId:itemId,quantity:1,restock:false}]
   },m,422,deniedKey);
   expect(denied.error.code).toBe('ATTESTATION_REQUIRED');
   const refundKey=crypto.randomUUID();
   const refund=await post<{data:{refundVerification:string;amountMinor:number}}>(
    request,'/orders/'+sale.data.id+'/returns',{
     idempotencyKey:refundKey,reason:'Refund confirmed on external payment terminal',
     method,attestedByCashier:true,items:[{orderItemId:itemId,quantity:1,restock:false}]
    },m,201,refundKey);
   expect(refund.data).toMatchObject({refundVerification:'cashier_attested',amountMinor:2500});
  }
 });
 test('mixed inclusive/exclusive prices persist immutable tax snapshots',async({request})=>{
  const m=await registerMerchant(request,'Tax Modes');
  const inclusive=await post<{data:{variantId:string}}>(request,'/products',{
   name:'Inclusive 18%',sku:'INC-'+crypto.randomUUID().slice(0,5),
   currency:'INR',priceMinor:11800,taxRateBps:1800,taxMode:'inclusive'
  },m,201);
  const exclusive=await post<{data:{variantId:string}}>(request,'/products',{
   name:'Exclusive 18%',sku:'EXC-'+crypto.randomUUID().slice(0,5),
   currency:'INR',priceMinor:10000,taxRateBps:1800,taxMode:'exclusive'
  },m,201);
  for(const v of [inclusive.data.variantId,exclusive.data.variantId])
   await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:v,delta:1,reason:'Tax fixture opening'},m,201);
  const shift=await openRegister(request,m);
  const key=crypto.randomUUID();
  const sold=await post<{data:{id:string;totalMinor:number;taxMinor:number}}>(request,'/checkout',{
   registerSessionId:shift,idempotencyKey:key,
   lines:[{variantId:inclusive.data.variantId,quantity:1},{variantId:exclusive.data.variantId,quantity:1}],
   tender:{method:'cash',amountMinor:23600}
  },m,201,key);
  expect(sold.data).toMatchObject({taxMinor:3600,totalMinor:23600});
  const detail=await get<{data:{items:Array<{taxMode:string;taxableMinor:number;taxMinor:number}>}}>(request,'/orders/'+sold.data.id);
  expect(detail.data.items.map(x=>[x.taxMode,x.taxableMinor,x.taxMinor])).toEqual([
   ['inclusive',10000,1800],['exclusive',10000,1800],
  ]);
 });
});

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

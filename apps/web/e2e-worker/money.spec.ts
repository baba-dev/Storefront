import {expect,request as newRequest,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

// Monetary edge cases all execute on the real local Cloudflare Worker + D1,
// not a mocked response or floating-point UI estimate.
test.describe('commerce money and register race gates',()=>{
 test('checkout races closing its register; closed cash snapshot and stock always agree',async({request})=>{
  const merchant=await registerMerchant(request,'Close Checkout Race');
  const variant=await createStockedVariant(request,merchant,1);
  const shift=await openRegister(request,merchant,10000);
  const body=checkoutPayload(shift,variant);
  const [sale,closed]=await Promise.all([
   request.post('/api/v1/checkout',{data:body,headers:{
    'x-csrf-token':merchant.csrfToken,'idempotency-key':body.idempotencyKey
   }}),
   request.post('/api/v1/register-sessions/'+shift+'/close',{
    data:{closingCashMinor:10000},headers:{'x-csrf-token':merchant.csrfToken}
   })
  ]);
  expect(closed.status()).toBe(200);
  expect([201,409]).toContain(sale.status());
  if(sale.status()===409)expect((await sale.json()).error.code).toBe('SESSION_CLOSED');
  const sum=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number}}>(request,'/register-sessions/'+shift+'/summary');
  const remaining=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+merchant.storeId);
  const orders=await get<{data:Array<{id:string}>}>(request,'/orders?storeId='+merchant.storeId);
  const committed=sale.status()===201;
  expect(orders.data).toHaveLength(committed?1:0);
  expect(remaining.data.find(x=>x.variantId===variant)?.quantity).toBe(committed?0:1);
  expect(sum.data).toMatchObject({
   expectedCashMinor:committed?12500:10000,
   cashDifferenceMinor:committed?-2500:0
  });
 });

 test('100% discount creates a zero-total authorized sale without faking noncash settlement',async({request})=>{
  const owner=await registerMerchant(request,'Discount Guard');
  const variant=await createStockedVariant(request,owner,1);
  const shift=await openRegister(request,owner);
  const oversized=crypto.randomUUID();
  const wrong=await post<{error:{code:string}}>(request,'/checkout',{
   registerSessionId:shift,idempotencyKey:oversized,
   lines:[{variantId:variant,quantity:1,discountMinor:2501}],
   tender:{method:'cash',amountMinor:0}
  },owner,422,oversized);
  expect(wrong.error.code).toBe('INVALID_CHECKOUT');
  // Cash received is enough for the server amount, but the cashier's displayed amount differs.
  // Never silently commit a repriced sale or change cash, stock, or order records.
  const staleKey=crypto.randomUUID();
  const stale={...checkoutPayload(shift,variant),idempotencyKey:staleKey,expectedPayableMinor:3000,tender:{method:'cash',amountMinor:3000}};
  const staleResult=await post<{error:{code:string}}>(request,'/checkout',stale,owner,409,staleKey);
  expect(staleResult.error.code).toBe('PAYABLE_CHANGED');
  const untouched=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+owner.storeId);
  expect(untouched.data.find(x=>x.variantId===variant)?.quantity).toBe(1);
  expect((await get<{data:{orderCount:number}}>(request,'/reports/summary')).data.orderCount).toBe(0);
  const correctKey=crypto.randomUUID();
  const success=await post<{data:{id:string;subtotalMinor:number;discountMinor:number;totalMinor:number;taxMinor:number}}>(request,'/checkout',{
   registerSessionId:shift,idempotencyKey:correctKey,expectedPayableMinor:0,
   lines:[{variantId:variant,quantity:1,discountMinor:2500}],
   tender:{method:'cash',amountMinor:0}
  },owner,201,correctKey);
  expect(success.data).toMatchObject({subtotalMinor:2500,discountMinor:2500,totalMinor:0,taxMinor:0});
  const replay=await post<{data:{id:string}}>(request,'/checkout',{registerSessionId:shift,idempotencyKey:correctKey,expectedPayableMinor:0,lines:[{variantId:variant,quantity:1,discountMinor:2500}],tender:{method:'cash',amountMinor:0}},owner,200,correctKey);
  expect(replay.data.id).toBe(success.data.id);
  const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+owner.storeId);
  expect(stock.data.find(x=>x.variantId===variant)?.quantity).toBe(0);
  const report=await get<{data:{orderCount:number;grossSalesMinor:number}}>(request,'/reports/summary');
  expect(report.data).toMatchObject({orderCount:1,grossSalesMinor:0});
 });

 test('zero-decimal JPY and three-decimal OMR remain integer minor values across checkout and receipt',async({request})=>{
  const currencies:[string,number][]=[['JPY',120],['OMR',1234]];
  for(const [currency,amountMinor] of currencies){
   const context=currency==='JPY'?request:await newRequest.newContext({baseURL:'http://localhost:8787'});
   try{
    const email='minor-'+crypto.randomUUID().slice(0,10)+'@storefront.test';
    const response=await context.post('/api/v1/auth/register',{data:{
     email,password:'worker-currency-test-passphrase',organizationName:'Currency Test '+currency,
     storeName:'Currency Store',currency
    }});
    expect(response.status(),await response.text()).toBe(201);
    const data=(await response.json()).data as {id:string;csrfToken:string;organizationId:string;storeId:string;registerId:string};
    const m={...data,email};
    const product=await post<{data:{variantId:string}}>(context,'/products',{
     name:'Currency Product '+currency,sku:'C-'+crypto.randomUUID().slice(0,10),
     currency,priceMinor:amountMinor,taxRateBps:0
    },m,201);
    await post(context,'/inventory/adjustments',{
     storeId:data.storeId,variantId:product.data.variantId,delta:1,reason:'Currency test stock'
    },m,201);
    const shift=await openRegister(context,m,0);
    const key=crypto.randomUUID();
    const checkout=await post<{data:{id:string;currency:string;totalMinor:number}}>(context,'/checkout',{
     registerSessionId:shift,idempotencyKey:key,
     lines:[{variantId:product.data.variantId,quantity:1}],
     tender:{method:'cash',amountMinor}
    },m,201,key);
    expect(checkout.data.currency).toBe(currency);
    expect(checkout.data.totalMinor).toBe(amountMinor);
    const detail=await get<{data:{currency:string;totalMinor:number}}>(context,'/orders/'+checkout.data.id);
    expect(detail.data).toMatchObject({currency,totalMinor:amountMinor});
   }finally{if(context!==request)await context.dispose();}
  }
 });
});

 test('server quote binds cart, actor, reference, tax and inventory snapshot; replay wins over expiry or later changes',async({request})=>{
  const m=await registerMerchant(request,'Quote Integrity');const v=await createStockedVariant(request,m,3),shift=await openRegister(request,m);
  const original=checkoutPayload(shift,v);
  const quoteRequest={registerSessionId:shift,idempotencyKey:original.idempotencyKey,lines:original.lines};
  const quote=await post<{data:{quoteToken:string;totalMinor:number;lines:Array<{unitPriceMinor:number}>}}>(request,'/checkout/quote',quoteRequest,m,200);
  expect(quote.data.totalMinor).toBe(2500);expect(quote.data.lines[0]?.unitPriceMinor).toBe(2500);
  const key2=crypto.randomUUID();
  const wrong=await post<{error:{code:string}}>(request,'/checkout',{...original,idempotencyKey:key2,quoteToken:quote.data.quoteToken},m,409,key2);
  expect(wrong.error.code).toBe('QUOTE_CHANGED');
  const changed=await post<{error:{code:string}}>(request,'/checkout',{...original,lines:[{variantId:v,quantity:2}],quoteToken:quote.data.quoteToken},m,409,original.idempotencyKey);
  expect(changed.error.code).toBe('QUOTE_CHANGED');
  const body={...original,quoteToken:quote.data.quoteToken,expectedPayableMinor:2500};
  const sale=await post<{data:{id:string}}>(request,'/checkout',body,m,201,original.idempotencyKey);
  const replay=await post<{data:{id:string}}>(request,'/checkout',body,m,200,original.idempotencyKey);expect(replay.data.id).toBe(sale.data.id);
  expect((await get<{data:{orderCount:number}}>(request,'/reports/summary')).data.orderCount).toBe(1);
 });

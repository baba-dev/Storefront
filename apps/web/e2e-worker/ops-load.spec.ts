import {expect,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

/** Bounded LOCAL Worker + D1 concurrency acceptance, not production load proof. */
test('12 stock-backed sales in bursts preserve cash, stock and close audit',async({request})=>{
 const m=await registerMerchant(request,'Operations Burst');
 const variant=await createStockedVariant(request,m,12);
 const shift=await openRegister(request,m,0);
 const elapsed:number[]=[],ids:string[]=[];
 for(let batch=0;batch<3;batch++){
  const tasks=Array.from({length:4},async()=>{
   const body=checkoutPayload(shift,variant);
   const start=performance.now();
   const response=await request.post('/api/v1/checkout',{
    data:body,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':body.idempotencyKey}
   });
   elapsed.push(performance.now()-start);
   expect(response.status(),await response.text()).toBe(201);
   const receipt=await response.json();
   const replay=await post<{data:{id:string}}>(request,'/checkout',body,m,200,body.idempotencyKey);
   expect(replay.data.id).toBe(receipt.data.id);
   return receipt.data.id as string;
  });
  ids.push(...await Promise.all(tasks));
 }
 expect(new Set(ids).size).toBe(12);
 const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(stock.data.find(x=>x.variantId===variant)?.quantity).toBe(0);
 const order=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+ids[0]);
 const refundKey=crypto.randomUUID();
 await post(request,'/orders/'+ids[0]+'/returns',{
  idempotencyKey:refundKey,registerSessionId:shift,method:'cash',
  reason:'Synthetic local refund',
  items:[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}]
 },m,201,refundKey);
 const cashKey=crypto.randomUUID();
 await post(request,'/register-sessions/'+shift+'/cash-movements',{
  idempotencyKey:cashKey,amountMinor:-100,reason:'Local test bank drop'
 },m,201,cashKey);
 const closeKey=crypto.randomUUID();
 await post(request,'/register-sessions/'+shift+'/close',{
  idempotencyKey:closeKey,closingCashMinor:27400,notes:'Bounded local load'
 },m,200,closeKey);
 const summary=await get<{data:{expectedCashMinor:number;cashDifferenceMinor:number;
  closeAuditCount:number;cashSnapshotDriftMinor:number}}>(request,
  '/register-sessions/'+shift+'/summary');
 expect(summary.data).toMatchObject({expectedCashMinor:27400,cashDifferenceMinor:0,
  closeAuditCount:1,cashSnapshotDriftMinor:0});
 const p95=[...elapsed].sort((a,b)=>a-b)[Math.ceil(elapsed.length*.95)-1]!;
 console.log(JSON.stringify({sales:12,concurrency:4,p95Ms:Math.round(p95),reconciled:true}));
 expect(p95).toBeLessThan(10000);
});

test('racing WAC sales never overstate COGS or destroy a fractional cent',async({request})=>{
 const m=await registerMerchant(request,'WAC Race Integrity');
 const product=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Fractional WAC Test',sku:'WAC-'+crypto.randomUUID().slice(0,8),
  priceMinor:2500,costMinor:50,currency:'INR',taxRateBps:0
 },m,201);
 const variant=product.data.variantId;
 // Two different acquisition costs create qty=2 and total cost=101 minor.
 for(const cost of [50,51])await post(request,'/inventory/adjustments',{
  storeId:m.storeId,variantId:variant,delta:1,unitCostMinor:cost,reason:'WAC acquisition cost'
 },m,201);
 const before=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(before.data.find(x=>x.variantId===variant)).toMatchObject({quantity:2,totalCostMinor:101});
 const shift=await openRegister(request,m,0);
 const bodies=[checkoutPayload(shift,variant),checkoutPayload(shift,variant)];
 const send=(b:typeof bodies[number])=>request.post('/api/v1/checkout',{
  data:b,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':b.idempotencyKey}
 });
 const first=await Promise.all(bodies.map(send));
 const ids:string[]=[];
 for(let i=0;i<first.length;i++){
  let response=first[i]!;
  // A stale cost snapshot is a controlled 409, never a partial commit.
  if(response.status()===409){
   expect((await response.json()).error.code).toBe('WAC_COST_STALE');
   response=await send(bodies[i]!); // same key, new server-side quote
  }
  expect(response.status(),await response.text()).toBe(201);
  ids.push((await response.json()).data.id);
 }
 expect(new Set(ids).size).toBe(2);
 const orderDetails=await Promise.all(ids.map(id=>get<{data:{items:Array<{cogsTotalMinor:number}>}>}>(request,'/orders/'+id)));
 const recognized=orderDetails.reduce((sum,o)=>sum+o.data.items.reduce((a,line)=>a+line.cogsTotalMinor,0),0);
 expect(recognized).toBe(101);
 const after=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(after.data.find(x=>x.variantId===variant)).toMatchObject({quantity:0,totalCostMinor:0});
});

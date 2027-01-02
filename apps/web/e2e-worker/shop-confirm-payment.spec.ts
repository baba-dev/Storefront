import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {checkoutPayload,get,openRegister,post,put,registerMerchant,type Merchant} from './support';
// Payment confirmation turns a shop order into a normal sale, against the real Worker + D1.
// Exact race interleavings are in tests/shop-confirm-payment.test.mjs.
const base='http://localhost:8787';
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:'toys@okbank',upiPayee:'Toy & Shop',contactText:'',policyText:'',lowStockThreshold:3,...over});
// Each simulated shopper gets its own /64: the order throttle keys IPv6 clients on their /64 prefix.
const shopperIp=()=>'2001:db8:'+crypto.randomUUID().slice(0,4)+':'+crypto.randomUUID().slice(0,4)+'::1';
const pickup={fulfilment:'pickup',paymentPreference:'pickup',address:undefined};
type Line={variantId:string;quantity:number};
type Shop={id:string;code:string;status:string;paymentState:string;totalMinor:number;orderId:string|null};
type Item={id:string;variantId:string|null;name:string;quantity:number;unitPriceMinor:number;taxMinor:number;taxableMinor:number;taxMode:string;totalMinor:number;cogsTotalMinor:number;costMinorSnapshot:number};
type Sale={id:string;orderNumber:string;status:string;registerSessionId:string|null;cashierEmail:string;subtotalMinor:number;discountMinor:number;taxMinor:number;
 roundingMinor:number;totalMinor:number;items:Item[];payments:Record<string,unknown>[]};
type Movement={delta:number;reason:string;referenceId:string|null;unitCostMinor:number;costDeltaMinor:number};
type Summary={orderCount:number;grossSalesMinor:number;taxMinor:number;grossCogsMinor:number;byTender:{method:string;count:number;amountMinor:number}[]};
test.describe('shop confirm payment',()=>{
 let m:Merchant,request:APIRequestContext,shopper:APIRequestContext;
 test.beforeAll(async()=>{
  request=await newRequest.newContext({baseURL:base});shopper=await newRequest.newContext({baseURL:base});
  m=await registerMerchant(request,'Shop Confirm');
 });
 test.afterAll(async()=>{await request.dispose();await shopper.dispose();});
 const open=async(run:()=>Promise<void>)=>{
  try{await put(request,'/shop-settings',settings(m),m);await run();}
  finally{await put(request,'/shop-settings',settings(m,{enabled:false}),m);}
 };
 async function variant(qty:number,extra:Record<string,unknown>={}){
  const r=await post<{data:{variantId:string}}>(request,'/products',{name:'Confirm Toy',sku:'SC-'+crypto.randomUUID().slice(0,8),priceMinor:2500,currency:'INR',taxRateBps:0,...extra},m);
  if(qty)await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:qty,reason:'shop confirm fixture'},m);
  return r.data.variantId;
 }
 async function place(items:Line[],over:Record<string,unknown>={}){
  const r=await shopper.post('/api/v1/shop/orders',{headers:{'cf-connecting-ip':shopperIp()},data:{
   idempotencyKey:crypto.randomUUID(),items,fulfilment:'delivery',paymentPreference:'cod',customer:{name:'Asha Rao',phone:'+91 98765 43210'},
   address:{line1:'12 MG Road',city:'Pune',pincode:'411001'},...over}});
  expect(r.status(),await r.text()).toBe(201);
  const code=(await r.json()).data.code as string;
  const found=(await get<{data:Shop[]}>(request,'/shop-orders?limit=100')).data.find(o=>o.code===code);
  expect(found).toBeTruthy();return found!;
 }
 const confirm=(id:string,over:Record<string,unknown>={},key:string=crypto.randomUUID())=>
  request.post('/api/v1/shop-orders/'+id+'/confirm-payment',{data:{idempotencyKey:key,method:'cash',...over},headers:{'x-csrf-token':m.csrfToken,'idempotency-key':key}});
 const cancel=(id:string)=>request.post('/api/v1/shop-orders/'+id+'/cancel',{data:{reason:'Customer asked'},headers:{'x-csrf-token':m.csrfToken}});
 async function confirmed(id:string,over:Record<string,unknown>={}){
  const r=await confirm(id,over);expect(r.status(),await r.text()).toBe(201);
  const shop=(await r.json()).data as Shop;expect(shop.orderId).toBeTruthy();return {shop,orderId:shop.orderId!};
 }
 const errorCode=async(r:{json():Promise<unknown>})=>((await r.json()) as {error:{code:string}}).error.code;
 const sale=async(id:string)=>(await get<{data:Sale}>(request,'/orders/'+id)).data;
 const stock=async(v:string)=>(await get<{data:{variantId:string;quantity:number;totalCostMinor:number}[]}>(request,'/inventory?limit=100')).data.find(b=>b.variantId===v)!;
 const moves=async(v:string)=>(await get<{data:Movement[]}>(request,'/inventory/movements?limit=100&variantId='+v)).data;
 const saleCount=async()=>(await get<{data:unknown[]}>(request,'/orders?limit=100')).data.length;
 const summary=async()=>(await get<{data:Summary}>(request,'/reports/summary')).data;

 test('converts to exactly one completed sale with matching totals, tax, cost and payment',async()=>{
  const a=await variant(10,{costMinor:333,taxRateBps:1800}),b=await variant(5,{priceMinor:1050,taxRateBps:500,taxMode:'inclusive'}),c=await variant(0,{priceMinor:700,costMinor:200});
  const off=await request.patch('/api/v1/variants/'+c,{data:{trackStock:false},headers:{'x-csrf-token':m.csrfToken}});expect(off.status(),await off.text()).toBe(200);
  await open(async()=>{
   const o=await place([{variantId:a,quantity:2},{variantId:b,quantity:1},{variantId:c,quantity:3}],{paymentPreference:'upi'});
   expect(o.totalMinor).toBe(5900+1050+2100+4000);
   const before={moves:[await moves(a),await moves(b),await moves(c)],sales:await saleCount(),report:await summary(),stock:await stock(a)};
   const {shop,orderId}=await confirmed(o.id,{method:'manual_upi',reference:' UPI-123 '});
   expect(shop).toMatchObject({id:o.id,status:'confirmed',paymentState:'confirmed'});
   const s=await sale(orderId);
   expect(s).toMatchObject({status:'completed',registerSessionId:null,cashierEmail:m.email,subtotalMinor:5000+1050+2100+4000,discountMinor:0,taxMinor:950,roundingMinor:0,totalMinor:o.totalMinor});
   expect(s.orderNumber).toMatch(/^FY\d{4}-[A-Z0-9]+-\d{6}$/);
   expect(s.payments).toHaveLength(1);
   expect(s.payments[0]).toMatchObject({method:'manual_upi',amountMinor:o.totalMinor,changeMinor:0,status:'confirmed_manual',reference:'UPI-123',verification:'cashier_attested'});
   expect(s.payments[0]!.attestedByUserId).toBeTruthy();
   const line=(v:string|null)=>s.items.find(i=>i.variantId===v)!;
   expect(s.items).toHaveLength(4);
   expect(line(a)).toMatchObject({quantity:2,unitPriceMinor:2500,taxMode:'exclusive',taxableMinor:5000,taxMinor:900,totalMinor:5900});
   expect(line(b)).toMatchObject({quantity:1,taxMode:'inclusive',taxableMinor:1000,taxMinor:50,totalMinor:1050});
   expect(line(c)).toMatchObject({quantity:3,totalMinor:2100,costMinorSnapshot:200,cogsTotalMinor:600});
   expect(line(null)).toMatchObject({name:'Delivery',quantity:1,totalMinor:4000,taxMinor:0,cogsTotalMinor:0});
   expect(s.items.reduce((n,i)=>n+i.totalMinor,0)).toBe(s.totalMinor);
   // The stock left at reservation: the sale takes its cost from there and moves nothing.
   const reserve=before.moves[0]!.find(x=>x.reason==='shop_reserve')!;
   expect(line(a)).toMatchObject({costMinorSnapshot:reserve.unitCostMinor,cogsTotalMinor:-reserve.costDeltaMinor});
   expect([await moves(a),await moves(b),await moves(c)]).toEqual(before.moves);
   expect(await stock(a)).toEqual(before.stock);
   expect(await saleCount()).toBe(before.sales+1);
   const receipt=(await get<{data:{order:{totalMinor:number;items:unknown[]}}}>(request,'/orders/'+orderId+'/receipt')).data;
   expect(receipt.order.totalMinor).toBe(o.totalMinor);expect(receipt.order.items).toHaveLength(4);
   expect(JSON.stringify(receipt)).not.toMatch(/cogs|costMinor/i);
   const report=await summary();
   expect(report.orderCount).toBe(before.report.orderCount+1);
   expect(report.grossSalesMinor-before.report.grossSalesMinor).toBe(o.totalMinor);
   expect(report.taxMinor-before.report.taxMinor).toBe(950);
   expect(report.grossCogsMinor-before.report.grossCogsMinor).toBe(s.items.reduce((n,i)=>n+i.cogsTotalMinor,0));
   expect(report.byTender.find(t=>t.method==='manual_upi')?.amountMinor).toBe(o.totalMinor);
  });
 });

 test('shares the register number sequence and keeps later statuses',async()=>{
  const v=await variant(10);
  await open(async()=>{
   const seq=(s:{orderNumber:string})=>Number(s.orderNumber.split('-').pop());
   const shift=await openRegister(request,m),pay=checkoutPayload(shift,v);
   const till=(await post<{data:{orderNumber:string}}>(request,'/checkout',pay,m,201,pay.idempotencyKey)).data;
   const o=await place([{variantId:v,quantity:1}],pickup);
   // Already packed: confirming the payment must not move it back.
   for(const s of ['confirmed','packed'])await post(request,'/shop-orders/'+o.id+'/status',{status:s},m,200);
   const {shop,orderId}=await confirmed(o.id);
   expect(shop).toMatchObject({status:'packed',paymentState:'confirmed'});
   const s=await sale(orderId);expect(seq(s)).toBe(seq(till)+1);expect(s.items).toHaveLength(1);
   const pay2=checkoutPayload(shift,v);
   const till2=(await post<{data:{orderNumber:string}}>(request,'/checkout',pay2,m,201,pay2.idempotencyKey)).data;
   expect(seq(till2)).toBe(seq(s)+1);
  });
 });

 test('repeated and concurrent confirmations stay one sale',async()=>{
  const v=await variant(10);
  await open(async()=>{
   const o=await place([{variantId:v,quantity:1}]),sales=await saleCount(),key=crypto.randomUUID();
   const both=await Promise.all([confirm(o.id,{},key),confirm(o.id,{},key)]);
   expect(both.map(r=>r.status()).sort()).toEqual([200,201]);
   const ids=await Promise.all(both.map(async r=>((await r.json()).data as Shop).orderId));
   const again=await confirm(o.id,{},key);expect(again.status()).toBe(200);ids.push((await again.json()).data.orderId);
   expect(new Set(ids).size).toBe(1);
   // The key belongs to that exact request.
   const changed=await confirm(o.id,{method:'manual_upi'},key);expect(changed.status()).toBe(409);
   expect(await errorCode(changed)).toBe('DUPLICATE_IDEMPOTENCY_CONFLICT');
   // A new key is a new claim of payment, which this order can no longer take.
   const other=await confirm(o.id);expect(other.status()).toBe(409);
   expect((await other.json()).error).toMatchObject({code:'ALREADY_PAID',details:[ids[0]]});
   expect(await saleCount()).toBe(sales+1);
   expect((await sale(ids[0]!)).payments).toHaveLength(1);
  });
 });

 test('confirm and cancel exclude each other, also when sent together',async()=>{
  const v=await variant(20);
  await open(async()=>{
   const gone=await place([{variantId:v,quantity:1}]);expect((await cancel(gone.id)).status()).toBe(200);
   const late=await confirm(gone.id);expect(late.status()).toBe(409);expect(await errorCode(late)).toBe('ORDER_CANCELLED');
   const paid=await place([{variantId:v,quantity:1}]);await confirmed(paid.id);
   const no=await cancel(paid.id);expect(no.status()).toBe(409);expect(await errorCode(no)).toBe('ALREADY_PAID');
   for(let i=0;i<4;i++){
    const start=(await stock(v)).quantity,sales=await saleCount(),o=await place([{variantId:v,quantity:2}]);
    const [c,x]=i%2?await Promise.all([confirm(o.id),cancel(o.id)]):(await Promise.all([cancel(o.id),confirm(o.id)])).reverse() as [Awaited<ReturnType<typeof confirm>>,Awaited<ReturnType<typeof cancel>>];
    const won=c.status()===201;
    expect([c.status(),x.status()]).toEqual(won?[201,409]:[409,200]);
    expect(await errorCode(won?x:c)).toBe(won?'ALREADY_PAID':'ORDER_CANCELLED');
    expect((await stock(v)).quantity).toBe(won?start-2:start);
    expect(await saleCount()).toBe(sales+(won?1:0));
    const end=(await get<{data:Shop}>(request,'/shop-orders/'+o.id)).data;
    expect(end).toMatchObject(won?{status:'confirmed',paymentState:'confirmed'}:{status:'cancelled',paymentState:'awaiting',orderId:null});
   }
  });
 });

 test('one returned item restocks through the normal returns flow',async()=>{
  const v=await variant(5,{costMinor:400,taxRateBps:1000});
  await open(async()=>{
   const o=await place([{variantId:v,quantity:2}]),{orderId}=await confirmed(o.id,{method:'manual_upi'});
   expect(await stock(v)).toMatchObject({quantity:3,totalCostMinor:1200});
   const line=(await sale(orderId)).items.find(i=>i.variantId===v)!,key=crypto.randomUUID();
   const back=await post<{data:{amountMinor:number;taxMinor:number}}>(request,'/orders/'+orderId+'/returns',{idempotencyKey:key,reason:'Changed mind',
    method:'manual_upi',attestedByCashier:true,items:[{orderItemId:line.id,quantity:1,restock:true}]},m,201,key);
   expect(back.data).toMatchObject({amountMinor:2750,taxMinor:250});
   expect(await stock(v)).toMatchObject({quantity:4,totalCostMinor:1600});
   expect((await sale(orderId)).status).toBe('partially_returned');
  });
 });

 test('rejects a cashier, a missing key header, an unknown method and an unknown order',async()=>{
  const v=await variant(5);
  await open(async()=>{
   const o=await place([{variantId:v,quantity:1}]),key=crypto.randomUUID(),path='/api/v1/shop-orders/'+o.id+'/confirm-payment';
   const email='shop-'+crypto.randomUUID().slice(0,9)+'@storefront.test';
   const invite=await post<{data:{devInvitationToken:string}}>(request,'/team/invitations',{email,role:'cashier'},m,201);
   const cashier=await newRequest.newContext({baseURL:base});
   try{
    const joined=await cashier.post('/api/v1/auth/invitations/accept',{data:{email,token:invite.data.devInvitationToken,password:'employee-ci-passphrase-2026'}});
    expect(joined.status(),await joined.text()).toBe(201);
    const denied=await cashier.post(path,{data:{idempotencyKey:key,method:'cash'},headers:{'x-csrf-token':(await joined.json()).data.csrfToken,'idempotency-key':key}});
    expect(denied.status()).toBe(403);
   }finally{await cashier.dispose();}
   const bare=await request.post(path,{data:{idempotencyKey:key,method:'cash'},headers:{'x-csrf-token':m.csrfToken}});
   expect(bare.status()).toBe(422);expect(await errorCode(bare)).toBe('IDEMPOTENCY_REQUIRED');
   expect((await confirm(o.id,{method:'external_card'})).status()).toBe(422);
   expect((await confirm(crypto.randomUUID())).status()).toBe(404);
   expect((await get<{data:Shop}>(request,'/shop-orders/'+o.id)).data).toMatchObject({status:'new',paymentState:'awaiting',orderId:null});
  });
 });
});

import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {get,post,put,registerMerchant,type Merchant} from './support';
// Merchant order queue against the real Worker + D1. Orders are placed through the public endpoint.
const base='http://localhost:8787';
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:'toys@okbank',upiPayee:'Toy & Shop',contactText:'',policyText:'',lowStockThreshold:3,...over});
// Each simulated shopper gets its own /64: the order throttle keys IPv6 clients on their /64 prefix.
const shopperIp=()=>'2001:db8:'+crypto.randomUUID().slice(0,4)+':'+crypto.randomUUID().slice(0,4)+'::1';
const pickup={fulfilment:'pickup',paymentPreference:'pickup',address:undefined};
type Line={variantId:string;quantity:number};
const order=(items:Line[],over:Record<string,unknown>={})=>({
 idempotencyKey:crypto.randomUUID(),items,fulfilment:'delivery',paymentPreference:'cod',
 customer:{name:'Asha Rao',phone:'+91 98765 43210',email:'asha@example.com'},address:{line1:'12 MG Road',city:'Pune',pincode:'411001'},...over});
type Balance={variantId:string;quantity:number;totalCostMinor:number;avgCostMinor?:number};
type Movement={delta:number;reason:string;referenceId:string|null;unitCostMinor:number;costDeltaMinor:number};
type Listed={id:string;code:string;status:string;paymentState:string;totalMinor:number};
async function staff(owner:APIRequestContext,m:Merchant,role:'manager'|'cashier'){
 const email='shop-'+crypto.randomUUID().slice(0,9)+'@storefront.test';
 const invite=await post<{data:{devInvitationToken:string}}>(owner,'/team/invitations',{email,role},m,201);
 const client=await newRequest.newContext({baseURL:base});
 const reply=await client.post('/api/v1/auth/invitations/accept',{data:{email,token:invite.data.devInvitationToken,password:'employee-ci-passphrase-2026'}});
 expect(reply.status(),await reply.text()).toBe(201);
 return {client,csrfToken:(await reply.json()).data.csrfToken as string};
}
test.describe('shop admin orders',()=>{
 let m:Merchant,other:Merchant,request:APIRequestContext,otherApi:APIRequestContext,shopper:APIRequestContext;
 test.beforeAll(async()=>{
  request=await newRequest.newContext({baseURL:base});otherApi=await newRequest.newContext({baseURL:base});shopper=await newRequest.newContext({baseURL:base});
  m=await registerMerchant(request,'Shop Admin');other=await registerMerchant(otherApi,'Shop Admin Other');
 });
 test.afterAll(async()=>{await request.dispose();await otherApi.dispose();await shopper.dispose();});
 const open=async(run:()=>Promise<void>)=>{
  try{await put(request,'/shop-settings',settings(m),m);await run();}
  finally{await put(request,'/shop-settings',settings(m,{enabled:false}),m);}
 };
 async function variant(qty:number,extra:Record<string,unknown>={}){
  const r=await post<{data:{variantId:string}}>(request,'/products',{name:'Admin Toy',sku:'SA-'+crypto.randomUUID().slice(0,8),priceMinor:2500,currency:'INR',taxRateBps:0,...extra},m);
  await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:qty,reason:'shop admin fixture'},m);
  return r.data.variantId;
 }
 async function place(items:Line[],over:Record<string,unknown>={}){
  const r=await shopper.post('/api/v1/shop/orders',{data:order(items,over),headers:{'cf-connecting-ip':shopperIp()}});
  expect(r.status(),await r.text()).toBe(201);
  const code=(await r.json()).data.code as string;
  const found=(await get<{data:Listed[]}>(request,'/shop-orders?limit=100')).data.find(o=>o.code===code);
  expect(found).toBeTruthy();return found!;
 }
 const balance=async(v:string)=>(await get<{data:Balance[]}>(request,'/inventory?limit=100')).data.find(b=>b.variantId===v)!;
 const moves=async(v:string)=>(await get<{data:Movement[]}>(request,'/inventory/movements?limit=100&variantId='+v)).data.filter(x=>x.reason.startsWith('shop_'));
 const status=(id:string,s:string)=>request.post('/api/v1/shop-orders/'+id+'/status',{data:{status:s},headers:{'x-csrf-token':m.csrfToken}});
 const cancel=(id:string,reason='Customer asked')=>request.post('/api/v1/shop-orders/'+id+'/cancel',{data:{reason},headers:{'x-csrf-token':m.csrfToken}});

 test('cancel releases stock exactly once and restores the cost pool',async()=>{
  const v=await variant(10,{costMinor:333});
  await open(async()=>{
   const before=await balance(v);expect(before).toMatchObject({quantity:10,totalCostMinor:3330});
   const o=await place([{variantId:v,quantity:3}]);
   expect(await balance(v)).toMatchObject({quantity:7,totalCostMinor:2331});
   const first=await cancel(o.id);expect(first.status(),await first.text()).toBe(200);
   expect((await first.json()).data).toMatchObject({status:'cancelled'});
   const second=await cancel(o.id);expect(second.status(),await second.text()).toBe(200);
   expect(await balance(v)).toMatchObject({quantity:10,totalCostMinor:3330,avgCostMinor:before.avgCostMinor});
   const list=await moves(v);
   expect(list.map(x=>x.reason).sort()).toEqual(['shop_release','shop_reserve']);
   expect(list.find(x=>x.reason==='shop_release')).toMatchObject({delta:3,unitCostMinor:333,costDeltaMinor:999});
   // Concurrent cancels release once.
   const o2=await place([{variantId:v,quantity:2}]);
   const both=await Promise.all([cancel(o2.id),cancel(o2.id)]);
   expect(both.map(r=>r.status())).toEqual([200,200]);
   expect(await balance(v)).toMatchObject({quantity:10,totalCostMinor:3330});
   expect((await moves(v)).filter(x=>x.reason==='shop_release')).toHaveLength(2);
   expect((await get<{data:{status:string}}>(request,'/shop-orders/'+o.id)).data.status).toBe('cancelled');
   // A cancelled order cannot move on.
   expect((await status(o.id,'confirmed')).status()).toBe(409);
  });
 });

 test('cancelling the last unit restores the pool too',async()=>{
  const v=await variant(2,{costMinor:700});
  await open(async()=>{
   const o=await place([{variantId:v,quantity:2}]);
   expect(await balance(v)).toMatchObject({quantity:0,totalCostMinor:0});
   expect((await cancel(o.id)).status()).toBe(200);
   expect(await balance(v)).toMatchObject({quantity:2,totalCostMinor:1400});
  });
 });

 test('status flow, illegal jumps and fulfilment-specific steps',async()=>{
  const v=await variant(10);
  await open(async()=>{
   const d=await place([{variantId:v,quantity:1}]);
   for(const bad of ['packed','shipped','completed','new','cancelled','bogus'])
    expect([409,422]).toContain((await status(d.id,bad)).status());
   const jump=await status(d.id,'packed');expect(jump.status()).toBe(409);
   expect((await jump.json()).error.code).toBe('INVALID_STATUS_TRANSITION');
   expect((await status(d.id,'confirmed')).status()).toBe(200);
   // Confirming never means paid.
   const read=(await get<{data:{status:string;paymentState:string}}>(request,'/shop-orders/'+d.id)).data;
   expect(read).toMatchObject({status:'confirmed',paymentState:'awaiting'});
   expect((await status(d.id,'packed')).status()).toBe(200);
   expect((await status(d.id,'ready')).status()).toBe(409);
   expect((await status(d.id,'shipped')).status()).toBe(200);
   expect((await status(d.id,'completed')).status()).toBe(200);
   expect((await status(d.id,'completed')).status()).toBe(409);
   const p=await place([{variantId:v,quantity:1}],pickup);
   await status(p.id,'confirmed');await status(p.id,'packed');
   expect((await status(p.id,'shipped')).status()).toBe(409);
   expect((await status(p.id,'ready')).status()).toBe(200);
   expect((await status(p.id,'completed')).status()).toBe(200);
   const detail=(await get<{data:Record<string,unknown>}>(request,'/shop-orders/'+d.id)).data;
   expect(detail).toMatchObject({code:d.code,customerName:'Asha Rao',customerPhone:'+91 98765 43210',customerEmail:'asha@example.com',
    fulfilment:'delivery',address:{city:'Pune'},totalMinor:6500});
   expect(detail.items).toMatchObject([{quantity:1,lineTotalMinor:2500}]);
   expect(JSON.stringify(detail)).not.toMatch(/token/i);
  });
 });

 test('queue filters by status, pages, and is scoped to the organization',async()=>{
  const v=await variant(20);
  await open(async()=>{
   const a=await place([{variantId:v,quantity:1}]),b=await place([{variantId:v,quantity:1}]),c=await place([{variantId:v,quantity:1}]);
   await status(b.id,'confirmed');
   const confirmed=(await get<{data:Listed[];page:{cursor:string|null}}>(request,'/shop-orders?status=confirmed')).data;
   expect(confirmed.map(o=>o.id)).toContain(b.id);expect(confirmed.map(o=>o.id)).not.toContain(a.id);
   const p1=await get<{data:Listed[];page:{cursor:string|null}}>(request,'/shop-orders?limit=2');
   expect(p1.data).toHaveLength(2);expect(p1.page.cursor).toBeTruthy();
   const p2=await get<{data:Listed[];page:{cursor:string|null}}>(request,'/shop-orders?limit=2&cursor='+encodeURIComponent(p1.page.cursor!));
   const ids=[...p1.data,...p2.data].map(o=>o.id);expect(new Set(ids).size).toBe(ids.length);
   const all=(await get<{data:Listed[]}>(request,'/shop-orders?limit=100')).data.map(o=>o.id);
   expect(all).toEqual(expect.arrayContaining([a.id,b.id,c.id]));
   await get(request,'/shop-orders?status=bogus',422);
   // The other organization sees nothing and cannot touch these orders.
   const theirs=await get<{data:Listed[]}>(otherApi,'/shop-orders?limit=100');expect(theirs.data).toEqual([]);
   const peek=await otherApi.get('/api/v1/shop-orders/'+a.id);expect(peek.status()).toBe(404);
   expect((await otherApi.post('/api/v1/shop-orders/'+a.id+'/cancel',{data:{reason:'x'},headers:{'x-csrf-token':other.csrfToken}})).status()).toBe(404);
   expect((await otherApi.post('/api/v1/shop-orders/'+a.id+'/status',{data:{status:'confirmed'},headers:{'x-csrf-token':other.csrfToken}})).status()).toBe(404);
   expect((await get<{data:{status:string}}>(request,'/shop-orders/'+a.id)).data.status).toBe('new');
  });
 });

 test('cashier cannot list, read or change orders; manager can',async()=>{
  const v=await variant(5);
  await open(async()=>{
   const o=await place([{variantId:v,quantity:1}]);
   const cashier=await staff(request,m,'cashier'),manager=await staff(request,m,'manager');
   const h={'x-csrf-token':cashier.csrfToken};
   expect((await cashier.client.get('/api/v1/shop-orders')).status()).toBe(403);
   expect((await cashier.client.get('/api/v1/shop-orders/'+o.id)).status()).toBe(403);
   expect((await cashier.client.post('/api/v1/shop-orders/'+o.id+'/status',{data:{status:'confirmed'},headers:h})).status()).toBe(403);
   expect((await cashier.client.post('/api/v1/shop-orders/'+o.id+'/cancel',{data:{reason:'x'},headers:h})).status()).toBe(403);
   expect((await manager.client.get('/api/v1/shop-orders')).status()).toBe(200);
   expect((await get<{data:{status:string}}>(request,'/shop-orders/'+o.id)).data.status).toBe('new');
  });
 });

 test('a paid order cannot be cancelled here',async()=>{
  const v=await variant(5);
  await open(async()=>{
   const o=await place([{variantId:v,quantity:2}]);
   // Payment confirmation arrives in a later change; flip the state directly in the local D1 to cover the guard.
   execFileSync('pnpm',['--filter','@storefront/api','exec','wrangler','d1','execute','storefront-dev','--local','--command',
    `UPDATE shop_orders SET payment_state='confirmed' WHERE id='${o.id}'`],{cwd:'../..',stdio:'pipe'});
   const r=await cancel(o.id);expect(r.status(),await r.text()).toBe(409);
   expect((await r.json()).error.code).toBe('ALREADY_PAID');
   expect((await balance(v)).quantity).toBe(3);
   expect((await moves(v)).filter(x=>x.reason==='shop_release')).toEqual([]);
  });
 });
});

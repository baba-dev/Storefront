import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {get,post,put,registerMerchant,type Merchant} from './support';
// Prices, tax, fee and stock are asserted against the real Worker + D1; nothing is mocked.
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:'toys@okbank',upiPayee:'Toy & Shop',contactText:'',policyText:'',lowStockThreshold:3,...over});
// The Worker counts orders per client address, so each test shopper gets its own.
// Each simulated shopper gets its own /64: the order throttle keys IPv6 clients on their /64 prefix.
const shopperIp=()=>'2001:db8:'+crypto.randomUUID().slice(0,4)+':'+crypto.randomUUID().slice(0,4)+'::1';
type Placed={code:string;statusToken:string;totalMinor:number;deliveryFeeMinor:number;paymentPreference:string;upiUri:string|null};
type Line={variantId:string;quantity:number}&Record<string,unknown>;
const order=(items:Line[],over:Record<string,unknown>={})=>({
 idempotencyKey:crypto.randomUUID(),items,fulfilment:'delivery',paymentPreference:'cod',
 customer:{name:'Asha Rao',phone:'+91 98765 43210'},address:{line1:'12 MG Road',city:'Pune',pincode:'411001'},...over});
const pickup={fulfilment:'pickup',paymentPreference:'pickup',address:undefined};
// Shoppers are anonymous: a separate context without the merchant's session cookie.
let shopper:APIRequestContext;
const send=(data:unknown,ip=shopperIp())=>shopper.post('/api/v1/shop/orders',{data,headers:{'cf-connecting-ip':ip}});
async function place(data:unknown,expected=201):Promise<Placed>{
 const r=await send(data);expect(r.status(),await r.text()).toBe(expected);return (await r.json()).data as Placed;
}
async function rejected(data:unknown,status:number,code:string,details:unknown[]=[]){
 const r=await send(data);expect(r.status(),await r.text()).toBe(status);
 expect((await r.json()).error).toMatchObject({code,details});
}
async function variant(api:APIRequestContext,m:Merchant,qty:number,extra:Record<string,unknown>={}){
 const r=await post<{data:{id:string;variantId:string}}>(api,'/products',{name:'Shop Toy',sku:'SO-'+crypto.randomUUID().slice(0,8),
  priceMinor:2500,currency:'INR',taxRateBps:0,...extra},m);
 if(qty)await post(api,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:qty,reason:'shop fixture'},m);
 return r.data;
}
type Balance={variantId:string;quantity:number;totalCostMinor:number};
const balance=async(api:APIRequestContext,v:string)=>
 (await get<{data:Balance[]}>(api,'/inventory?limit=100')).data.find(b=>b.variantId===v);
type Movement={delta:number;reason:string;referenceId:string|null;unitCostMinor:number;costDeltaMinor:number};
const reserves=async(api:APIRequestContext,v:string)=>
 (await get<{data:Movement[]}>(api,'/inventory/movements?limit=100&variantId='+v)).data.filter(x=>x.reason==='shop_reserve');

test.describe('shop orders',()=>{
 let m:Merchant,request:APIRequestContext;
 // One merchant for the whole file: sign-ups are rate limited per address.
 test.beforeAll(async()=>{
  const baseURL='http://localhost:8787';
  request=await newRequest.newContext({baseURL});shopper=await newRequest.newContext({baseURL});
  m=await registerMerchant(request,'Shop Orders');
 });
 test.afterAll(async()=>{await request.dispose();await shopper.dispose();});
 // Only one shop may be enabled per deployment, so it never stays on after a test.
 const open=async(api:APIRequestContext,run:()=>Promise<void>,over:Record<string,unknown>={})=>{
  try{await put(api,'/shop-settings',settings(m,over),m);await run();}
  finally{await put(api,'/shop-settings',settings(m,{enabled:false}),m);}
 };

 test('places order and reserves stock',async()=>{
  const a=await variant(request,m,10,{costMinor:333}),b=await variant(request,m,5);
  await open(request,async()=>{
   const r=await send(order([{variantId:a.variantId,quantity:3},{variantId:b.variantId,quantity:1}],{paymentPreference:'upi'}));
   expect(r.status(),await r.text()).toBe(201);
   expect(r.headers()['cache-control']).toBe('no-store');
   const placed=(await r.json()).data as Placed;
   expect(Object.keys(placed).sort()).toEqual(['code','deliveryFeeMinor','paymentPreference','statusToken','totalMinor','upiUri']);
   expect(placed).toMatchObject({totalMinor:14000,deliveryFeeMinor:4000,paymentPreference:'upi'});
   expect(placed.upiUri).toBe('upi://pay?pa=toys@okbank&pn=Toy%20%26%20Shop&am=140.00&cu=INR&tn='+placed.code);
   expect(await balance(request,a.variantId)).toMatchObject({quantity:7,totalCostMinor:2331});
   expect(await balance(request,b.variantId)).toMatchObject({quantity:4});
   const [move,...rest]=await reserves(request,a.variantId);expect(rest).toEqual([]);
   expect(move).toMatchObject({delta:-3,unitCostMinor:333,costDeltaMinor:-999});
   expect(move!.referenceId).toBeTruthy();
   const cod=await place(order([{variantId:b.variantId,quantity:1}]));expect(cod.upiUri).toBeNull();
  });
 });

 test('ignores client-sent totals and applies register tax rules',async()=>{
  const exclusive=await variant(request,m,5,{taxRateBps:1800}),inclusive=await variant(request,m,5,{taxRateBps:1800,taxMode:'inclusive'});
  await open(request,async()=>{
   const placed=await place({...order([{variantId:exclusive.variantId,quantity:1,priceMinor:1,lineTotalMinor:1}]),
    totalMinor:1,deliveryFeeMinor:0,organizationId:crypto.randomUUID(),storeId:crypto.randomUUID()});
   expect(placed).toMatchObject({totalMinor:2950+4000,deliveryFeeMinor:4000});
   expect((await place(order([{variantId:inclusive.variantId,quantity:2}],pickup))).totalMinor).toBe(5000);
  });
 });

 test('last unit race',async()=>{
  const a=await variant(request,m,1,{costMinor:700}),b=await variant(request,m,8,{costMinor:333});
  await open(request,async()=>{
   const replies=await Promise.all([1,2].map(()=>send(order([{variantId:a.variantId,quantity:1}]))));
   expect(replies.map(r=>r.status()).sort()).toEqual([201,409]);
   const lost=replies.find(r=>r.status()===409)!;
   expect((await lost.json()).error).toMatchObject({code:'STOCK_CONFLICT',details:[a.variantId]});
   expect(await balance(request,a.variantId)).toMatchObject({quantity:0,totalCostMinor:0});
   expect(await reserves(request,a.variantId)).toHaveLength(1);
   // Parallel buyers with a moving cost pool: every unit sells once, no shopper sees a costing error.
   const burst=await Promise.all(Array.from({length:6},()=>send(order([{variantId:b.variantId,quantity:2}]))));
   expect(burst.map(r=>r.status()).sort()).toEqual([201,201,201,201,409,409]);
   expect(await balance(request,b.variantId)).toMatchObject({quantity:0,totalCostMinor:0});
   const moves=await reserves(request,b.variantId);expect(moves).toHaveLength(4);
   expect(moves.reduce((sum,x)=>sum+x.costDeltaMinor,0)).toBe(-8*333);
  });
 });

 test('a short line rejects the whole order',async()=>{
  const a=await variant(request,m,5),b=await variant(request,m,1);
  await open(request,async()=>{
   await rejected(order([{variantId:a.variantId,quantity:1},{variantId:b.variantId,quantity:2}]),409,'STOCK_CONFLICT',[b.variantId]);
   expect((await balance(request,a.variantId))!.quantity).toBe(5);
   expect(await reserves(request,a.variantId)).toEqual([]);
  });
 });

 test('idempotent replay',async()=>{
  const a=await variant(request,m,5);
  await open(request,async()=>{
   const body=order([{variantId:a.variantId,quantity:2}],{paymentPreference:'upi'}),first=await place(body);
   // The replay is the original answer even if price, UPI id and stock changed since.
   await put(request,'/shop-settings',settings(m,{upiId:'new@okbank',deliveryFeeMinor:9000}),m);
   expect(await place(body,200)).toEqual(first);
   expect((await balance(request,a.variantId))!.quantity).toBe(3);
   const status=await shopper.get('/api/v1/shop/orders/'+first.code,{headers:{'x-order-token':first.statusToken}});
   expect(status.status()).toBe(200);
   await rejected({...body,items:[{variantId:a.variantId,quantity:1}]},409,'DUPLICATE_IDEMPOTENCY_CONFLICT');
   expect(await reserves(request,a.variantId)).toHaveLength(1);
   // Same key sent several times at once.
   const twin=order([{variantId:a.variantId,quantity:1}]);
   const replies=await Promise.all([1,2,3].map(()=>send(twin)));
   expect(replies.map(r=>r.status()).sort()).toEqual([200,200,201]);
   expect(new Set(await Promise.all(replies.map(r=>r.text()))).size).toBe(1);
   expect((await balance(request,a.variantId))!.quantity).toBe(2);
   // The same when the order takes all the stock: its twins must not be told the item is gone.
   // tests/shop-order-replay.test.mjs forces the exact timing; here it is left to chance.
   const last=await variant(request,m,2),all=order([{variantId:last.variantId,quantity:2}]);
   const same=await Promise.all([1,2,3].map(()=>send(all)));
   expect(same.map(r=>r.status()).sort()).toEqual([200,200,201]);
   expect(new Set(await Promise.all(same.map(r=>r.text()))).size).toBe(1);
   expect((await balance(request,last.variantId))!.quantity).toBe(0);
   // A replay is answered even when the shopper has used up the order allowance.
   const ip=shopperIp(),mine=order([{variantId:a.variantId,quantity:1}]);
   expect((await send(mine,ip)).status()).toBe(201);
   for(let i=0;i<7;i++)expect((await send(mine,ip)).status()).toBe(200);
  });
 });

 test('rejects hidden or non-sellable variant',async()=>{
  const ok=await variant(request,m,5),hidden=await variant(request,m,5,{shopVisible:false}),kit=await variant(request,m,0);
  await put(request,'/catalog/variants/'+kit.variantId+'/bundle',{components:[{variantId:ok.variantId,quantity:1}]},m);
  await open(request,async()=>{
   for(const bad of [hidden.variantId,kit.variantId,crypto.randomUUID()])
    await rejected(order([{variantId:ok.variantId,quantity:1},{variantId:bad,quantity:1}]),422,'ITEM_UNAVAILABLE',[bad]);
   expect((await balance(request,ok.variantId))!.quantity).toBe(5);
  });
 });

 test('untracked variant sells without a stock movement',async()=>{
  const a=await variant(request,m,0);
  const off=await request.patch('/api/v1/variants/'+a.variantId,{data:{trackStock:false},headers:{'x-csrf-token':m.csrfToken}});
  expect(off.status(),await off.text()).toBe(200);
  await open(request,async()=>{
   await place(order([{variantId:a.variantId,quantity:4}]));
   expect(await reserves(request,a.variantId)).toEqual([]);
  });
 });

 test('free delivery threshold and pickup fee 0',async()=>{
  const a=await variant(request,m,20);
  await open(request,async()=>{
   expect(await place(order([{variantId:a.variantId,quantity:1}]))).toMatchObject({deliveryFeeMinor:4000,totalMinor:6500});
   expect(await place(order([{variantId:a.variantId,quantity:2}]))).toMatchObject({deliveryFeeMinor:0,totalMinor:5000});
   expect(await place(order([{variantId:a.variantId,quantity:1}],pickup))).toMatchObject({deliveryFeeMinor:0,totalMinor:2500});
  },{freeDeliveryOverMinor:5000});
 });

 test('rejects combinations the shop does not offer',async()=>{
  const a=await variant(request,m,5),items=[{variantId:a.variantId,quantity:1}];
  await open(request,async()=>{
   await rejected(order(items,{paymentPreference:'pickup'}),422,'VALIDATION_ERROR');
   await rejected(order([...items,...items]),422,'VALIDATION_ERROR');
   await rejected(order(items,{address:undefined}),422,'VALIDATION_ERROR');
   await put(request,'/shop-settings',settings(m,{codEnabled:false}),m);
   await rejected(order(items),422,'PAYMENT_UNAVAILABLE');
   await put(request,'/shop-settings',settings(m,{upiId:null}),m);
   await rejected(order(items,{paymentPreference:'upi'}),422,'PAYMENT_UNAVAILABLE');
   await put(request,'/shop-settings',settings(m,{pickupEnabled:false}),m);
   await rejected(order(items,pickup),422,'FULFILMENT_UNAVAILABLE');
   expect((await balance(request,a.variantId))!.quantity).toBe(5);
  });
  await rejected(order(items),404,'SHOP_DISABLED');
 });

 test('honeypot writes nothing',async()=>{
  const a=await variant(request,m,5);
  await open(request,async()=>{
   const body=order([{variantId:a.variantId,quantity:2}]),fake=await place({...body,website:'http://spam.example'});
   expect(fake).toMatchObject({totalMinor:9000,deliveryFeeMinor:4000,paymentPreference:'cod',upiUri:null});
   expect(fake.code).toMatch(/^SO-[0-9A-Z]{8}$/);expect(fake.statusToken).toMatch(/^[\w-]{43}$/);
   expect((await balance(request,a.variantId))!.quantity).toBe(5);
   expect(await reserves(request,a.variantId)).toEqual([]);
   const status=await shopper.get('/api/v1/shop/orders/'+fake.code,{headers:{'x-order-token':fake.statusToken}});
   expect(status.status()).toBe(404);
   // Nothing was stored under the key either: the same key still places a first real order.
   await place({...body,website:''});
  });
 });

 test('rate limit returns 429 on sixth request',async()=>{
  const a=await variant(request,m,20);
  await open(request,async()=>{
   const ip=shopperIp(),one=()=>send(order([{variantId:a.variantId,quantity:1}]),ip);
   for(let i=0;i<5;i++)expect((await one()).status()).toBe(201);
   const sixth=await one();expect(sixth.status()).toBe(429);expect((await sixth.json()).error.code).toBe('RATE_LIMITED');
   expect((await balance(request,a.variantId))!.quantity).toBe(15);
  });
 });

 test('status requires token',async()=>{
  const a=await variant(request,m,5);
  await open(request,async()=>{
   const placed=await place(order([{variantId:a.variantId,quantity:2}])),other=await place(order([{variantId:a.variantId,quantity:1}]));
   const read=(code:string,token?:string)=>shopper.get('/api/v1/shop/orders/'+code,token===undefined?{}:{headers:{'x-order-token':token}});
   const ok=await read(placed.code,placed.statusToken);expect(ok.status()).toBe(200);
   expect(ok.headers()['cache-control']).toBe('no-store');
   expect((await ok.json()).data).toEqual({code:placed.code,status:'new',paymentState:'awaiting',fulfilment:'delivery',
    items:[{name:'Shop Toy',quantity:2,lineTotalMinor:5000}],totalMinor:9000,deliveryFeeMinor:4000});
   const bodies=new Set<string>();
   for(const bad of [await read(placed.code),await read(placed.code,''),await read(placed.code,'nope'),
    await read(placed.code,other.statusToken),await read('SO-ZZZZZZZZ',placed.statusToken)]){
    expect(bad.status()).toBe(404);bodies.add(await bad.text());
   }
   expect(bodies.size).toBe(1); // a wrong token and an unknown code are indistinguishable
  });
 });
});

import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {get,post,registerMerchant,type Merchant} from './support';
const base='http://localhost:8787';
async function staff(owner:APIRequestContext,m:Merchant,role:'manager'|'cashier'|'inventory'){
 const email='employee-'+crypto.randomUUID().slice(0,9)+'@storefront.test';
 const invite=await post<{data:{devInvitationToken:string}}>(owner,'/team/invitations',{email,role},m,201);
 const client=await newRequest.newContext({baseURL:base});
 const reply=await client.post('/api/v1/auth/invitations/accept',{
  data:{email,token:invite.data.devInvitationToken,password:'employee-ci-passphrase-2026'}
 });
 expect(reply.status(),await reply.text()).toBe(201);
 const csrfToken=(await reply.json()).data.csrfToken as string;
 return {client,csrfToken};
}
const protectedGets=[
 '/auth/me','/organization','/stores','/registers','/team','/team/invitations',
 '/categories','/products','/variants','/inventory','/inventory/movements','/customers',
 '/inventory/transfers','/register-sessions/active?registerId=00000000-0000-0000-0000-000000000000',
 '/orders','/reports/summary','/reports/products','/suppliers','/purchase-orders',
 '/billing/plan','/integrations/woocommerce/status','/integrations/woocommerce/events',
 '/integrations/woocommerce/orders','/media/00000000-0000-0000-0000-000000000000'
];
test('all registered business route groups reject anonymous read requests',async({request})=>{
 for(const route of protectedGets){
  const res=await request.get('/api/v1'+route);
  expect(res.status(),'anonymous '+route).toBe(401);
 }
});
test('owner/manager/cashier/inventory capability boundaries hold in real D1',async({request})=>{
 const m=await registerMerchant(request,'RBAC Matrix');
 const product=await post<{data:{id:string;variantId:string}}>(request,'/products',{
  name:'Controlled price',sku:'RBAC-'+crypto.randomUUID().slice(0,8),currency:'INR',
  priceMinor:1000,taxRateBps:0
 },m,201);
 const manager=await staff(request,m,'manager');
 const cashier=await staff(request,m,'cashier');
 const inventory=await staff(request,m,'inventory');
 try{
  const managerPlan=await manager.client.get('/api/v1/billing/plan');
  expect(managerPlan.status()).toBe(403);
  const staffPrices=await cashier.client.get('/api/v1/variants');
  expect(staffPrices.status()).toBe(200);
  const staffVariants=(await staffPrices.json()).data;
  expect(staffVariants[0]?.costMinor).toBeUndefined();
  const staffProduct=await cashier.client.get('/api/v1/products/'+product.data.id);
  expect(staffProduct.status()).toBe(200);
  expect((await staffProduct.json()).data.variants[0]?.costMinor).toBeUndefined();
  const edit=await cashier.client.patch('/api/v1/variants/'+product.data.variantId,{
   data:{priceMinor:0},headers:{'x-csrf-token':cashier.csrfToken}
  });
  expect(edit.status()).toBe(403);
  const deniedRefundKey=crypto.randomUUID();
  const cashierRefund=await cashier.client.post('/api/v1/orders/'+crypto.randomUUID()+'/returns',{
   data:{idempotencyKey:deniedRefundKey,registerSessionId:crypto.randomUUID(),
    method:'cash',reason:'Not authorized',
    items:[{orderItemId:crypto.randomUUID(),quantity:1,restock:false}]},
   headers:{'x-csrf-token':cashier.csrfToken,'idempotency-key':deniedRefundKey}
  });
  expect(cashierRefund.status()).toBe(403);
  const cashierReport=await cashier.client.get('/api/v1/reports/summary');
  expect(cashierReport.status()).toBe(403);
  const stockChange=await inventory.client.post('/api/v1/inventory/adjustments',{
   data:{storeId:m.storeId,variantId:product.data.variantId,delta:1,reason:'Inventory staff approved'},
   headers:{'x-csrf-token':inventory.csrfToken}
  });
  expect(stockChange.status()).toBe(201);
  const priceByStockStaff=await inventory.client.patch('/api/v1/variants/'+product.data.variantId,{
   data:{priceMinor:1,taxRateBps:0},headers:{'x-csrf-token':inventory.csrfToken}
  });
  expect(priceByStockStaff.status()).toBe(403);
  const canRename=await inventory.client.patch('/api/v1/variants/'+product.data.variantId,{
   data:{name:'Updated inventory description'},headers:{'x-csrf-token':inventory.csrfToken}
  });
  expect(canRename.status()).toBe(200);
  const cannotCreatePricedItem=await inventory.client.post('/api/v1/products',{
   data:{name:'Free exploit',sku:'BAD-'+crypto.randomUUID().slice(0,6),priceMinor:0,currency:'INR'},
   headers:{'x-csrf-token':inventory.csrfToken}
  });
  expect(cannotCreatePricedItem.status()).toBe(403);
  expect((await inventory.client.get('/api/v1/orders')).status()).toBe(403);
  // Discount privilege is not inferred from role in the browser: the Worker rejects it.
  const shift=await post<{data:{id:string}}>(request,'/register-sessions/open',
   {registerId:m.registerId,openingCashMinor:0},m,201);
  const discountKey=crypto.randomUUID();
  const discountedCart={registerSessionId:shift.data.id,idempotencyKey:discountKey,
   lines:[{variantId:product.data.variantId,quantity:1,discountMinor:1000}],
   tender:{method:'cash',amountMinor:0}};
  const cashierDiscount=await cashier.client.post('/api/v1/checkout',{
   data:discountedCart,headers:{'x-csrf-token':cashier.csrfToken,'idempotency-key':discountKey}
  });
  expect(cashierDiscount.status()).toBe(403);
  const managerSaleKey=crypto.randomUUID();
  const managerSale=await manager.client.post('/api/v1/checkout',{
   data:{...discountedCart,idempotencyKey:managerSaleKey},
   headers:{'x-csrf-token':manager.csrfToken,'idempotency-key':managerSaleKey}
  });
  expect(managerSale.status(),await managerSale.text()).toBe(201);
  const managerSaleId=(await managerSale.json()).data.id as string;
  const restrictedOrder=await cashier.client.get('/api/v1/orders/'+managerSaleId);
  expect(restrictedOrder.status()).toBe(403);
  const cashierList=await cashier.client.get('/api/v1/orders');
  expect(cashierList.status()).toBe(200);
  expect((await cashierList.json()).data).toHaveLength(0);
  for(const uri of [
   '/api/v1/billing/plan','/api/v1/reports/products','/api/v1/purchase-orders',
   '/api/v1/suppliers','/api/v1/team','/api/v1/integrations/woocommerce/status'
  ])expect((await cashier.client.get(uri)).status(),'cashier denied '+uri).toBe(403);
  for(const uri of [
   '/api/v1/orders','/api/v1/reports/summary','/api/v1/billing/plan','/api/v1/team',
   '/api/v1/integrations/woocommerce/events'
  ])expect((await inventory.client.get(uri)).status(),'inventory denied '+uri).toBe(403);
  const forbiddenStock=await cashier.client.post('/api/v1/inventory/adjustments',{
   data:{storeId:m.storeId,variantId:product.data.variantId,delta:1,reason:'Disallowed cashier stock'},
   headers:{'x-csrf-token':cashier.csrfToken}
  });
  expect(forbiddenStock.status()).toBe(403);
  expect((await manager.client.get('/api/v1/reports/summary')).status()).toBe(200);
  expect((await request.get('/api/v1/billing/plan')).status()).toBe(200);
 }finally{await Promise.all([manager.client.dispose(),cashier.client.dispose(),inventory.client.dispose()]);}
});
test('foreign tenant IDs cannot be read or mutated across business resources',async({request})=>{
 const owner=await registerMerchant(request,'Tenant Guard A');
 const outsider=await newRequest.newContext({baseURL:base});
 try{
  const other=await registerMerchant(outsider,'Tenant Guard B');
  const product=await post<{data:{id:string;variantId:string}}>(request,'/products',{
   name:'Tenant private product',sku:'PRIVATE-'+crypto.randomUUID().slice(0,8),priceMinor:1999,currency:'INR'
  },owner,201);
  const customer=await post<{data:{id:string}}>(request,'/customers',{name:'Tenant private customer'},owner,201);
  const entry=await outsider.get('/api/v1/products/'+product.data.id);
  expect(entry.status()).toBe(404);
  const variantEdit=await outsider.patch('/api/v1/variants/'+product.data.variantId,{
   data:{priceMinor:1},headers:{'x-csrf-token':other.csrfToken}
  });
  expect(variantEdit.status()).toBe(404);
  const leaked=await outsider.get('/api/v1/customers/'+customer.data.id);
  expect(leaked.status()).toBe(404);
  const changed=await outsider.patch('/api/v1/customers/'+customer.data.id,{
   data:{name:'Foreign rewrite'},headers:{'x-csrf-token':other.csrfToken}
  });
  expect(changed.status()).toBe(404);
  const inventory=await outsider.get('/api/v1/inventory?storeId='+owner.storeId);
  expect(inventory.status()).toBe(404);
  const transferKey=crypto.randomUUID();
  const transfer=await outsider.post('/api/v1/inventory/transfers',{
   data:{idempotencyKey:transferKey,fromStoreId:owner.storeId,toStoreId:other.storeId,variantId:product.data.variantId,quantity:1},
   headers:{'x-csrf-token':other.csrfToken,'idempotency-key':transferKey}
  });
  expect(transfer.status()).toBe(404);
  const select=await outsider.post('/api/v1/auth/select-organization',{
   data:{organizationId:owner.organizationId},headers:{'x-csrf-token':other.csrfToken}
  });
  expect(select.status()).toBe(403);
  expect((await get<{data:{organizationId:string}}>(outsider,'/auth/me')).data.organizationId).toBe(other.organizationId);
 }finally{await outsider.dispose();}
});

test('cashier No Sale drawer requires single-use manager approval scoped to the correct shift',async({request})=>{
 const owner=await registerMerchant(request,'No Sale Security');
 const shift=await post<{data:{id:string}}>(request,'/register-sessions/open',{
  registerId:owner.registerId,openingCashMinor:1000
 },owner,201);
 const cashier=await staff(request,owner,'cashier');
 try{
  const denied=await cashier.client.post('/api/v1/register-sessions/'+shift.data.id+'/drawer-open',{
   data:{reason:'Till check, no sale'},headers:{'x-csrf-token':cashier.csrfToken}
  });
  expect(denied.status()).toBe(403);
  const approved=await post<{data:{overrideToken:string}}>(request,'/auth/manager-override',{
   action:'drawer_open',registerSessionId:shift.data.id,
   email:owner.email,password:'worker-local-testing-123456'
  },owner,201);
  const postDrawer=(sessionId:string)=>cashier.client.post('/api/v1/register-sessions/'+sessionId+'/drawer-open',{
   data:{reason:'Till check, no sale',overrideToken:approved.data.overrideToken},
   headers:{'x-csrf-token':cashier.csrfToken}
  });
  const wrong=await postDrawer(crypto.randomUUID());
  expect(wrong.status()).toBe(409); // no open foreign shift
  const first=await postDrawer(shift.data.id);
  expect(first.status(),await first.text()).toBe(201);
  const used=await postDrawer(shift.data.id);
  expect(used.status()).toBe(409);
  expect((await used.json()).error.code).toBe('OVERRIDE_ALREADY_USED');
 }finally{await cashier.client.dispose();}
});

test('manager-approved cashier discount remains idempotent after approval token is consumed',async({request})=>{
 const owner=await registerMerchant(request,'Discount Retry Integrity');
 const p=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Manager-approved discount',sku:'OVR-'+crypto.randomUUID().slice(0,8),
  priceMinor:2500,currency:'INR',taxRateBps:0
 },owner,201);
 await post(request,'/inventory/adjustments',{
  storeId:owner.storeId,variantId:p.data.variantId,delta:1,
  reason:'Stocked for manager override test'
 },owner,201);
 const shift=await post<{data:{id:string}}>(request,'/register-sessions/open',{
  registerId:owner.registerId,openingCashMinor:0
 },owner,201);
 const cashier=await staff(request,owner,'cashier');
 try{
  const issued=await post<{data:{overrideToken:string}}>(request,'/auth/manager-override',{
   action:'discount',registerSessionId:shift.data.id,
   email:owner.email,password:'worker-local-testing-123456'
  },owner,201);
  const key=crypto.randomUUID();
  const body={idempotencyKey:key,registerSessionId:shift.data.id,
   overrideToken:issued.data.overrideToken,
   lines:[{variantId:p.data.variantId,quantity:1,discountMinor:100}],
   tender:{method:'cash',amountMinor:2400}};
  const charge=(data:typeof body)=>cashier.client.post('/api/v1/checkout',{
   data,headers:{'x-csrf-token':cashier.csrfToken,'idempotency-key':key}
  });
  const first=await charge(body);
  expect(first.status(),await first.text()).toBe(201);
  const original=(await first.json()).data.id;
  const retry=await charge(body);
  expect(retry.status(),await retry.text()).toBe(200);
  expect((await retry.json()).data.id).toBe(original);
  const changed=await charge({...body,lines:[{...body.lines[0]!,discountMinor:101}]});
  expect(changed.status()).toBe(409);
 }finally{await cashier.client.dispose();}
});

test('cashier refund manager authorization is single-use but HTTP replay remains safe',async({request})=>{
 const owner=await registerMerchant(request,'Refund Retry Integrity');
 const product=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Refund after network loss',sku:'RR-'+crypto.randomUUID().slice(0,8),
  priceMinor:2500,currency:'INR',taxRateBps:0
 },owner,201);
 await post(request,'/inventory/adjustments',{
  storeId:owner.storeId,variantId:product.data.variantId,delta:1,reason:'Refund test stock'
 },owner,201);
 const shift=await post<{data:{id:string}}>(request,'/register-sessions/open',{
  registerId:owner.registerId,openingCashMinor:0
 },owner,201);
 const saleKey=crypto.randomUUID();
 const sale=await post<{data:{id:string}}>(request,'/checkout',{
  idempotencyKey:saleKey,registerSessionId:shift.data.id,
  lines:[{variantId:product.data.variantId,quantity:1}],
  tender:{method:'cash',amountMinor:2500}
 },owner,201,saleKey);
 const detail=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sale.data.id);
 const cashier=await staff(request,owner,'cashier');
 try{
  const auth=await post<{data:{overrideToken:string}}>(request,'/auth/manager-override',{
   action:'refund',registerSessionId:shift.data.id,
   email:owner.email,password:'worker-local-testing-123456'
  },owner,201);
  const key=crypto.randomUUID();
  const body={idempotencyKey:key,registerSessionId:shift.data.id,method:'cash',
   overrideToken:auth.data.overrideToken,reason:'Refund for duplicate charge',
   items:[{orderItemId:detail.data.items[0]!.id,quantity:1,restock:true}]};
  const send=(payload:typeof body)=>cashier.client.post('/api/v1/orders/'+sale.data.id+'/returns',{
   data:payload,headers:{'x-csrf-token':cashier.csrfToken,'idempotency-key':key}
  });
  const first=await send(body);
  expect(first.status(),await first.text()).toBe(201);
  const id=(await first.json()).data.id as string;
  const retry=await send(body);
  expect(retry.status(),await retry.text()).toBe(200);
  expect((await retry.json()).data.id).toBe(id);
  const changed=await send({...body,reason:'Another refund claim'});
  expect(changed.status()).toBe(409);
 }finally{await cashier.client.dispose();}
});

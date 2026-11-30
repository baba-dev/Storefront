/**
 * Runtime integration smoke tests against Wrangler dev and LOCAL D1 only.
 * Never point at production. Uses generated demo merchants and fake manual cash.
 */
import assert from 'node:assert/strict';

const host=process.env.STOREFRONT_TEST_URL??'http://127.0.0.1:8787';
if(!['http://127.0.0.1:8787','http://localhost:8787'].includes(host))throw Error('Refusing to test a non-local API');
const trace=crypto.randomUUID().slice(0,8);
async function req(method,path,body,session={},expected=200,idempotencyKey){
 const headers={'Accept':'application/json'};
 if(body!==undefined)headers['Content-Type']='application/json';
 if(session.cookie)headers.Cookie=session.cookie;
 if(session.csrf)headers['X-CSRF-Token']=session.csrf;
 if(idempotencyKey)headers['Idempotency-Key']=idempotencyKey;
 const res=await fetch(host+'/api/v1'+path,{
  method,headers,body:body===undefined?undefined:JSON.stringify(body)
 });
 const raw=await res.text();let data;
 try{data=JSON.parse(raw);}catch{throw Error(method+' '+path+' returned non-JSON '+res.status+': '+raw.slice(0,400));}
 if(expected!=null)assert.equal(res.status,expected,method+' '+path+': '+JSON.stringify(data));
 return {data,headers:res.headers};
}
function authResult(r){
 assert.ok(r.data.data?.csrfToken,'csrfToken expected');
 const cookie=r.headers.get('set-cookie')?.split(';')[0];
 assert.ok(cookie?.startsWith('storefront_session='));
 return {cookie,csrf:r.data.data.csrfToken,...r.data.data};
}
const owner=authResult(await req('POST','/auth/register',{
 email:'owner-'+trace+'@storefront.test',password:'passphrase-for-tests-12345',
 organizationName:'Fixture Store '+trace,storeName:'Main Test Store',currency:'INR'
},undefined,201));
const other=authResult(await req('POST','/auth/register',{
 email:'other-'+trace+'@storefront.test',password:'passphrase-for-tests-12345',
 organizationName:'Other Fixture '+trace,storeName:'Other Store',currency:'INR'
},undefined,201));
// Browser-stretched credential flow (what staging/production require): register + login with passwordKey only.
{
 const key='K'.repeat(43),email='key-'+trace+'@storefront.test';
 await req('POST','/auth/register',{email,passwordKey:key,organizationName:'Key Store '+trace,storeName:'Key Store',currency:'INR'},undefined,201);
 authResult(await req('POST','/auth/login',{email,passwordKey:key}));
 await req('POST','/auth/login',{email,passwordKey:'L'.repeat(43)},{},401);
 await req('POST','/auth/login',{email,passwordKey:key,password:'passphrase-for-tests-12345'},{},422);
 await req('POST','/auth/login',{email,passwordKey:'too-short'},{},422);
 await req('POST','/auth/login',{email},{},422);
 // A raw-password login cannot unlock a key-based account.
 await req('POST','/auth/login',{email,password:'passphrase-for-tests-12345'},{},401);
}
const who=await req('GET','/auth/me',undefined,owner);
assert.equal(who.data.data.organizationId,owner.organizationId);
await req('GET','/auth/me',undefined,{},401);
await req('POST','/categories',{name:'Invalid CSRF'}, {cookie:owner.cookie},403);
const product=await req('POST','/products',{
 name:'Test LED Lamp',sku:'TEST-'+trace,priceMinor:49900,currency:'INR'
},owner,201);
const id=product.data.data.variantId;
assert.ok(id);
await req('POST','/inventory/adjustments',{
 storeId:owner.storeId,variantId:id,delta:1,reason:'Opening inventory'
},owner,201);
const badTenant=await req('POST','/inventory/adjustments',{
 storeId:owner.storeId,variantId:id,delta:1,reason:'Cross tenant'
},other,404);
assert.equal(badTenant.data.error.code,'NOT_FOUND');
const shift=await req('POST','/register-sessions/open',{registerId:owner.registerId,openingCashMinor:10000},owner,201);
const shiftId=shift.data.data.id;
await req('POST','/register-sessions/open',{registerId:owner.registerId,openingCashMinor:0},owner,409);
const checkout=(key,quantity)=>req('POST','/checkout',{
 registerSessionId:shiftId,idempotencyKey:key,lines:[{variantId:id,quantity}],
 tender:{method:'cash',amountMinor:quantity*49900}
},owner,null,key);
const key1=crypto.randomUUID(),key2=crypto.randomUUID();
const results=await Promise.allSettled([checkout(key1,1),checkout(key2,1)]);
const passed=results.filter(r=>r.status==='fulfilled'&&r.value.data.data?.status==='completed');
const rejected=results.filter(r=>r.status==='fulfilled'&&r.value.data.error?.code==='STOCK_CONFLICT');
assert.equal(passed.length,1,'Exactly one concurrent checkout must succeed');
assert.equal(rejected.length,1,'The other checkout must reject insufficient stock');
const winnerIndex=results.findIndex(r=>r.status==='fulfilled'&&r.value.data.data?.status==='completed');
const winnerKey=winnerIndex===0?key1:key2;
const original=results[winnerIndex].value.data.data;
const replay=await req('POST','/checkout',{
 registerSessionId:shiftId,idempotencyKey:winnerKey,lines:[{variantId:id,quantity:1}],
 tender:{method:'cash',amountMinor:49900}
},owner,200,winnerKey);
assert.equal(replay.data.data.id,original.id,'Idempotent replay must return same committed order');
await req('POST','/checkout',{
 registerSessionId:shiftId,idempotencyKey:winnerKey,lines:[{variantId:id,quantity:2}],
 tender:{method:'cash',amountMinor:99800}
},owner,409,winnerKey);
const orders=await req('GET','/orders',undefined,owner);
assert.equal(orders.data.data.length,1,'Last available unit must only sell once');
const orderId=orders.data.data[0].id;
assert.equal(orders.data.data[0].totalMinor,49900);
const outside=await req('GET','/orders/'+orderId,undefined,other,404);
assert.equal(outside.data.error.code,'NOT_FOUND');
const detail=await req('GET','/orders/'+orderId,undefined,owner);
assert.equal(detail.data.data.items.length,1);
const sum=await req('GET','/reports/summary',undefined,owner);
assert.equal(sum.data.data.orderCount,1);
const refundKey=crypto.randomUUID();
const originalRefund={idempotencyKey:refundKey,registerSessionId:shiftId,
 reason:'Customer returned the item',method:'cash',
 items:[{orderItemId:detail.data.data.items[0].id,quantity:1,restock:true}]};
const refund=await req('POST','/orders/'+orderId+'/returns',originalRefund,owner,201,refundKey);
assert.equal(refund.data.data.amountMinor,49900);
const refundReplay=await req('POST','/orders/'+orderId+'/returns',originalRefund,owner,200,refundKey);
assert.equal(refundReplay.data.data.id,refund.data.data.id,'Refund replay must preserve refund ID');
const duplicateRefundKey=crypto.randomUUID();
await req('POST','/orders/'+orderId+'/returns',{
 ...originalRefund,idempotencyKey:duplicateRefundKey,reason:'Duplicate return'
},owner,409,duplicateRefundKey);
const balance=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
assert.equal(balance.data.data[0].quantity,1,'Refund restocks the sold unit exactly once');
const sessionSummary=await req('GET','/register-sessions/'+shiftId+'/summary',undefined,owner);
assert.equal(sessionSummary.data.data.expectedCashMinor,10000);
await req('POST','/register-sessions/'+shiftId+'/close',{closingCashMinor:10000},owner);
const afterCloseKey=crypto.randomUUID();
await req('POST','/checkout',{
 registerSessionId:shiftId,idempotencyKey:afterCloseKey,lines:[{variantId:id,quantity:1}],
 tender:{method:'cash',amountMinor:49900}
},owner,409,afterCloseKey);

const plan=await req('GET','/billing/plan',undefined,owner);
assert.equal(plan.data.data.plan,'free');
await req('POST','/stores',{name:'Free plan blocked second store'},owner,403);
await req('POST','/registers',{storeId:owner.storeId,name:'Second register blocked'},owner,403);
const importRows=[{name:'Notebook A',sku:'NOTE-'+trace,priceMinor:35000,initialStock:3},{name:'Notebook B',sku:'PEN-'+trace,priceMinor:5000}];
const dryRun=await req('POST','/catalog/imports',{storeId:owner.storeId,rows:importRows},owner);
assert.equal(dryRun.data.data.valid,true);
assert.equal(dryRun.data.data.dryRun,true);
const applied=await req('POST','/catalog/imports',{dryRun:false,storeId:owner.storeId,rows:importRows},owner,201);
assert.equal(applied.data.data.created.length,2);
await req('POST','/catalog/imports',{dryRun:false,storeId:owner.storeId,rows:importRows},owner,200).then(r=>assert.equal(r.data.data.valid,false));

const supplier=await req('POST','/suppliers',{name:'Test Wholesale Supplier'},owner,201);
const purchased=await req('POST','/purchase-orders',{
 storeId:owner.storeId,supplierId:supplier.data.data.id,
 items:[{variantId:applied.data.data.created[0].variantId,quantity:5,unitCostMinor:10000}]
},owner,201);
const poId=purchased.data.data.id,poLineId=purchased.data.data.items[0].id;
const receiptKey1=crypto.randomUUID();
await req('POST','/purchase-orders/'+poId+'/receive',{
 idempotencyKey:receiptKey1,items:[{itemId:poLineId,quantity:2}]
},owner,201,receiptKey1);
await req('POST','/purchase-orders/'+poId+'/receive',{
 idempotencyKey:receiptKey1,items:[{itemId:poLineId,quantity:2}]
},owner,200,receiptKey1);
const receiptKey2=crypto.randomUUID();
await req('POST','/purchase-orders/'+poId+'/receive',{
 idempotencyKey:receiptKey2,items:[{itemId:poLineId,quantity:3}]
},owner,201,receiptKey2);
const po=await req('GET','/purchase-orders/'+poId,undefined,owner);
assert.equal(po.data.data.status,'received');
assert.equal(po.data.data.items[0].receivedQuantity,5);
const stockAfterPurchase=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
assert.equal(stockAfterPurchase.data.data.find(row=>row.variantId===applied.data.data.created[0].variantId)?.quantity,8);

// Customer attribution must be organization-scoped and preserved in committed order history.
const localCustomer=await req('POST','/customers',{name:'Loyal Buyer '+trace},owner,201);
const foreignCustomer=await req('POST','/customers',{name:'Another Tenant Buyer '+trace},other,201);
const linkedShift=await req('POST','/register-sessions/open',{registerId:owner.registerId,openingCashMinor:0},owner,201);
const linkedBase={
 registerSessionId:linkedShift.data.data.id,
 lines:[{variantId:applied.data.data.created[0].variantId,quantity:1}],
 tender:{method:'cash',amountMinor:35000}
};
const foreignKey=crypto.randomUUID();
const foreignSale=await req('POST','/checkout',{
 ...linkedBase,idempotencyKey:foreignKey,customerId:foreignCustomer.data.data.id
},owner,404,foreignKey);
assert.equal(foreignSale.data.error.code,'CUSTOMER_NOT_FOUND');
const linkedKey=crypto.randomUUID();
const linkedPayload={...linkedBase,idempotencyKey:linkedKey,customerId:localCustomer.data.data.id};
const linkedSale=await req('POST','/checkout',linkedPayload,owner,201,linkedKey);
const linkedDetail=await req('GET','/orders/'+linkedSale.data.data.id,undefined,owner);
assert.equal(linkedDetail.data.data.customerId,localCustomer.data.data.id);
const linkedReplay=await req('POST','/checkout',linkedPayload,owner,200,linkedKey);
assert.equal(linkedReplay.data.data.id,linkedSale.data.data.id);

const staffEmail='cashier-'+trace+'@storefront.test';
const invite=await req('POST','/team/invitations',{email:staffEmail,role:'cashier'},owner,201);
assert.ok(invite.data.data.devInvitationToken,'Developer-only invite token should be returned');
const staff=authResult(await req('POST','/auth/invitations/accept',{
 email:staffEmail,token:invite.data.data.devInvitationToken,password:'cashier-account-password-98765'
},undefined,201));
await req('POST','/products',{name:'Blocked',priceMinor:100,currency:'INR'},staff,403);
const cashierCustomers=await req('GET','/customers',undefined,staff);
assert.equal(Array.isArray(cashierCustomers.data.data),true);
const cashierOwnOrders=await req('GET','/orders',undefined,staff);
assert.equal(cashierOwnOrders.data.data.length,0,'Cashier should not see other employees sales');
await req('GET','/orders/'+orderId,undefined,staff,403);
await req('GET','/reports/summary',undefined,staff,403);

const changed=await req('PATCH','/team/'+staff.id,{role:'manager'},owner);
assert.equal(changed.data.data.role,'manager');
const whoStaff=await req('GET','/auth/me',undefined,staff);
assert.equal(whoStaff.data.data.role,'manager');
await req('DELETE','/team/'+staff.id,undefined,owner);
await req('GET','/auth/me',undefined,staff,401);

console.log('Storefront API smoke passed: session auth, CSRF, tenant boundaries, catalog, stock, concurrent checkout, order, return and cash reconciliation.');

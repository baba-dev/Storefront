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
 return {data,headers:res.headers,status:res.status};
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
// Race two identical signups. The loser must not create a second organization or session.
{
 const input={email:'race-'+trace+'@storefront.test',passwordKey:'Z'.repeat(43),organizationName:'Race fixture',storeName:'Test shop'};
 const attempts=await Promise.all([0,1].map(()=>req('POST','/auth/register',input,{},null)));
 assert.equal(attempts.filter(x=>x.data.data?.csrfToken).length,1);
 const loser=attempts.find(x=>x.data.error);
 assert.equal(loser?.data.error.code,'ALREADY_REGISTERED');
 assert.equal(loser.headers.get('set-cookie'),null);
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
// A foreign tenant must never allocate a barcode to another merchant's variant.
await req('POST','/variants/'+id+'/barcode/generate',undefined,other,404);
const [allocatedA,allocatedB]=await Promise.all([
 req('POST','/variants/'+id+'/barcode/generate',undefined,owner),
 req('POST','/variants/'+id+'/barcode/generate',undefined,owner)
]);
const generated=allocatedA.data.data.barcode;
assert.match(generated,/^SF[0-9A-HJKMNP-TV-Z]{9}$/);
assert.equal(allocatedB.data.data.barcode,generated);
const barcodeLookup=await req('GET','/variants?barcode='+generated,undefined,owner);
assert.equal(barcodeLookup.data.data[0].id,id);
const alias='ALIAS-'+trace;
await req('POST','/variants/'+id+'/barcode-aliases',{barcode:alias,format:'code128'},other,404);
await req('POST','/variants/'+id+'/barcode-aliases',{barcode:alias,format:'code128'},owner);
await req('POST','/variants/'+id+'/barcode-aliases',{barcode:alias,format:'code128'},owner);
assert.equal((await req('GET','/variants?barcode='+alias.toLowerCase(),undefined,owner)).data.data[0].id,id);
await req('POST','/products',{name:'Collision',sku:alias,priceMinor:100,currency:'INR'},owner,409);
await req('POST','/variants/'+id+'/barcode-aliases',{barcode:'4006381333932',format:'ean13'},owner,422);
await req('POST','/variants/'+id+'/barcode-aliases/remove',{barcode:alias},owner);
assert.equal((await req('GET','/variants?barcode='+alias,undefined,owner)).data.data.length,0);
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

// Phase 1-4 POS features: org settings, store code, split tender, sequential fiscal-year receipt,
// staff PIN switching, single-use manager discount override, drawer open, and rich reports.
await req('PATCH','/organization',{
  defaultTaxRateBps:1800,taxInclusive:false,cashRoundingMinor:50,
  receiptHeader:'FIXTURE HEADER',receiptFooter:'THANK YOU',taxId:'29ABCDE1234F1Z5',fiscalYearStartMonth:4
},owner);
const orgAfter=await req('GET','/organization',undefined,owner);
assert.equal(orgAfter.data.data.cashRoundingMinor,50);
assert.equal(orgAfter.data.data.receiptHeader,'FIXTURE HEADER');
assert.equal(orgAfter.data.data.taxId,'29ABCDE1234F1Z5');
await req('PATCH','/stores/'+owner.storeId,{address:'42 Market St',code:'M01'},owner);

const pinCashierEmail='pin-cashier-'+trace+'@storefront.test';
const pinInvite=await req('POST','/team/invitations',{email:pinCashierEmail,role:'cashier'},owner,201);
const pinCashier=authResult(await req('POST','/auth/invitations/accept',{
  email:pinCashierEmail,token:pinInvite.data.data.devInvitationToken,password:'pin-cashier-password-12345'
},undefined,201));
await req('POST','/team/me/pin',{pin:'2468'},owner);
await req('POST','/team/me/pin',{pin:'1357'},pinCashier);
const ops=await req('GET','/team/operators',undefined,pinCashier);
assert.ok(ops.data.data.some(o=>o.id===owner.id&&o.hasPin));

const ov=await req('POST','/auth/manager-override',{
  action:'discount',registerSessionId:linkedShift.data.data.id,managerUserId:owner.id,pin:'2468'
},pinCashier,201);
const overrideToken=ov.data.data.overrideToken;
assert.ok(overrideToken);

const splitKey=crypto.randomUUID();
const splitSale=await req('POST','/checkout',{
  registerSessionId:linkedShift.data.data.id,
  idempotencyKey:splitKey,
  overrideToken,
  lines:[{variantId:applied.data.data.created[0].variantId,quantity:1,discountMinor:5000}],
  tenders:[
    {method:'manual_upi',amountMinor:15000,attestedByCashier:true,reference:'UTR-SPLIT-1'},
    {method:'cash',amountMinor:20000}
  ]
},pinCashier,201,splitKey);
assert.match(splitSale.data.data.orderNumber,/^FY\d{4}-M01-000003$/);
assert.equal(splitSale.data.data.totalMinor,30000);
assert.equal(splitSale.data.data.changeMinor,5000);
const splitReceipt=await req('GET','/orders/'+splitSale.data.data.id+'/receipt',undefined,pinCashier);
assert.equal(splitReceipt.data.data.organization.receiptHeader,'FIXTURE HEADER');
assert.equal(splitReceipt.data.data.store.address,'42 Market St');
assert.equal(splitReceipt.data.data.order.payments.length,2);

// Receipt templates and public snapshots. Exercise local R2 when present.
{
 const route='/orders/'+splitSale.data.data.id;
 const upload=await fetch(host+'/api/v1/media',{method:'POST',headers:{Cookie:owner.cookie,'X-CSRF-Token':owner.csrf,'Content-Type':'image/png'},
  body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
 const media=await upload.json();
 if(upload.status!==201)assert.equal(media.error.code,'STORAGE_UNAVAILABLE');
 const logoAssetId=media.data?.id??null;
 const template={version:1,preset:'beautiful',accent:'#AB2140',logoAssetId,defaultPaper:'thermal',
  show:{logo:true,storeContact:true,taxId:true,customer:true,sku:false,productImage:true,productDescription:true,
   taxBreakdown:false,payments:true,qr:false,warranty:true,signature:false},
  texts:{header:'Shop',footer:'Come again',warrantyNotes:'',terms:''},signature:{customer:false,authorised:false,label:''}};
 await req('PATCH','/organization',{receiptTemplate:template},pinCashier,403);
 await req('PATCH','/organization',{receiptTemplate:{...template,logoAssetId:logoAssetId??crypto.randomUUID()}},other,404);
 for(const bad of [{accent:'red'},{version:2},{texts:{...template.texts,terms:'a'.repeat(801)}}]){
  await req('PATCH','/organization',{receiptTemplate:{...template,...bad}},owner,422);
 }
 const saved=await req('PATCH','/organization',{receiptTemplate:{...template,ignored:1},logoUrl:'https://example.invalid'},owner);
 assert.deepEqual(saved.data.data.receiptTemplate,template);
 assert.equal(saved.data.data.logoUrl,logoAssetId?'/api/v1/media/'+logoAssetId:null);
 await req('PATCH','/organization',{receiptFooter:'Thank you'},owner);
 for(const path of ['/auth/me','/organization'])assert.deepEqual((await req('GET',path,undefined,owner)).data.data.receiptTemplate,template);
 const storePath='/stores/'+owner.storeId;
 await req('PATCH',storePath,{website:'javascript:alert(1)'},owner,422);
 await req('PATCH',storePath,{phone:'1'},other,404);
 await req('PATCH',storePath,{phone:'123',email:'shop@example.org',website:'shop.example.org'},owner);
 await req('PATCH',storePath,{email:null},owner);
 const productPath='/products/'+applied.data.data.created[0].productId;
 await req('PATCH',productPath,{description:'  '+'x'.repeat(150),imageAssetId:logoAssetId},owner);
 const receipt=(await req('GET',route+'/receipt',undefined,pinCashier)).data.data;
 assert.equal(receipt.store.phone,'123');assert.equal(receipt.store.email,null);
 assert.equal(receipt.order.items[0].shortDescription,'x'.repeat(140));
 assert.equal(receipt.order.items[0].imageUrl,saved.data.data.logoUrl);
 assert.deepEqual(receipt.organization.receiptTemplate,template);
 assert.equal(receipt.order.totalMinor,splitSale.data.data.totalMinor);
 assert.ok(!JSON.stringify(receipt).includes('costMinor'));
 await req('GET',route+'/receipt',undefined,other,404);
 const createShare=async kind=>(await req('POST',route+'/receipt-shares',{id:crypto.randomUUID(),kind},pinCashier)).data.data.token;
 const redeem=async token=>(await req('POST','/receipt-shares/redeem',{token})).data.data;
 const standard=await createShare('standard'),gift=await createShare('gift');
 await req('PATCH','/organization',{receiptTemplate:null},owner);
 await req('PATCH',productPath,{description:'Changed'},owner);
 const snapshot=await redeem(standard);
 assert.equal(snapshot.receiptTemplate.preset,'beautiful');
 assert.equal(snapshot.lines[0].shortDescription,'x'.repeat(140));
 assert.equal(snapshot.storeContact.phone,'123');
 if(logoAssetId){
  assert.match(snapshot.logoUrl,/^data:image\/png;base64,/);
  assert.equal(snapshot.lines[0].imageUrl,snapshot.logoUrl);
  assert.ok(!JSON.stringify(snapshot).includes(logoAssetId));
 }
 assert.doesNotMatch(JSON.stringify(snapshot),/UTR-SPLIT|costMinor|customerName|customerId|\/api\/v1\/media/);
 assert.doesNotMatch(JSON.stringify(await redeem(gift)),/Minor|imageUrl|logo|shortDescription|storeContact|receiptTemplate|currency/);
 await req('POST',route+'/receipt-shares/revoke',{},owner);
 await req('POST','/receipt-shares/redeem',{token:standard},undefined,404);
}

// A cashier can add exactly the code and variant a manager approved, once.
{
 const create=async name=>(await req('POST','/products',{name,priceMinor:1500,currency:'INR'},owner,201)).data.data;
 const primary=await create('Scan fixture'),secondary=await create('Weighted fixture');
 const path='/variants/'+primary.variantId;
 const scan=async (code,session=pinCashier,expected=200,store=owner.storeId)=>
  (await req('GET','/catalog/scan-lookup?storeId='+store+'&code='+encodeURIComponent(code),undefined,session,expected)).data.data;
 assert.deepEqual(await scan('unknown'),{kind:'none',variant:null});
 await scan('unknown',other,404);
 await scan('unknown',{},401);
 await scan('invalid\n',owner,422);
 await req('PATCH',path,{barcode:'FIRST'},pinCashier,403);
 const approve=async barcode=>(await req('POST','/auth/manager-override',{
  action:'barcode_link',variantId:primary.variantId,barcode,managerUserId:owner.id,pin:'2468'
 },pinCashier,201)).data.data.overrideToken;
 const grant=await approve('FIRST');
 const payload={barcode:'FIRST',overrideToken:grant,source:'scan_camera'};
 await req('POST',path+'/barcode/link',{...payload,priceMinor:1},pinCashier,422);
 await req('POST',path+'/barcode/link',{...payload,barcode:'DIFFERENT'},pinCashier,409);
 await req('POST','/variants/'+secondary.variantId+'/barcode/link',payload,pinCashier,409);
 const race=await Promise.all([0,1].map(()=>req('POST',path+'/barcode/link',payload,pinCashier,null)));
 assert.equal(race.filter(r=>r.data.data?.placement==='main').length,1);
 assert.equal(race.filter(r=>r.data.error?.code==='LINK_NOT_APPROVED').length,1);
 const alt=await req('POST',path+'/barcode/link',{barcode:'SECOND',overrideToken:await approve('SECOND')},pinCashier);
 assert.equal(alt.data.data.placement,'alternate');
 const promote=path+'/barcode/make-main';
 await req('POST',promote,{barcode:'SECOND'},other,404);
 await req('POST',promote,{barcode:'SECOND'},pinCashier,403);
 await req('POST',promote,{barcode:'unknown'},owner,404);
 for(let i=0;i<2;i++)await req('POST',promote,{barcode:'SECOND'},owner);
 const first=await scan('first');
 assert.equal(first.kind,'variant');assert.equal(first.variant.barcode,'SECOND');
 assert.deepEqual(first.variant.barcodeAliases,['FIRST']);
 assert.equal(first.variant.costMinor,undefined);
 assert.equal(first.variant.priceMinor,1500);
 const ean=plu=>{
  const digits='21'+plu+'00750';
  const sum=[...digits].reduce((n,d,i)=>n+Number(d)*(i%2?3:1),0);
  return digits+(10-sum%10)%10;
 };
 const measurement='/catalog/variants/'+secondary.variantId+'/measurement';
 const weighted={mode:'weighted',unit:'kg',scalePlu:'12345',quantityStep:5};
 const exact=ean('12345');
 await req('PATCH',path,{barcode:exact,source:'scan_wedge'},owner);
 assert.equal((await scan(exact)).kind,'variant');
 assert.equal((await req('PUT',measurement,weighted,owner,422)).data.error.code,'RESERVED_CODE');
 await req('PATCH',path,{barcode:'THIRD'},owner);
 await req('PUT',measurement,weighted,owner);
 const weight=await scan(exact);
 assert.equal(weight.kind,'weighted');assert.equal(weight.variant.selectedQuantity,750);
 assert.equal(weight.variant.id,secondary.variantId);
 for(const [method,url,body] of [
  ['PATCH',path,{barcode:exact}],['POST',path+'/barcode-aliases',{barcode:exact}],
  ['POST','/products',{name:'Reserved',sku:exact,currency:'INR',priceMinor:10}]
 ])assert.equal((await req(method,url,body,owner,422)).data.error.code,'RESERVED_CODE');
 const cross=await req('POST','/products',{name:'Allowed',barcode:exact,currency:'INR',priceMinor:10},other,201);
 assert.equal((await scan(exact,other,200,other.storeId)).variant.id,cross.data.data.variantId);
 const events=(await req('GET','/audit-log?limit=100',undefined,owner)).data.data.filter(e=>e.targetId===primary.variantId);
 const edits=events.filter(e=>e.action==='variant.barcode.updated');
 assert.equal(edits.length,2);
 assert.deepEqual(JSON.parse(edits.find(e=>JSON.parse(e.detailJson).new===exact).detailJson),{old:'SECOND',new:exact,source:'scan_wedge'});
 assert.equal(events.filter(e=>e.action==='variant.barcode.promoted').length,1);
 const serialized=await create('Serial fixture');
 await req('POST','/inventory/adjustments',{storeId:owner.storeId,variantId:serialized.variantId,delta:1,reason:'Serial test'},owner,201);
 await req('POST','/inventory/serials',{storeId:owner.storeId,variantId:serialized.variantId,kind:'serial',identifiers:['THIRD']},owner,201);
 const serial=await scan('THIRD');
 assert.equal(serial.kind,'serial');assert.equal(serial.variant.id,serialized.variantId);
 assert.equal(serial.variant.selectedSerialItem.identifier,'THIRD');
}

// Reusing the single-use override token must fail with 409 OVERRIDE_ALREADY_USED.
const reuseKey=crypto.randomUUID();
await req('POST','/checkout',{
  registerSessionId:linkedShift.data.data.id,idempotencyKey:reuseKey,overrideToken,
  lines:[{variantId:applied.data.data.created[0].variantId,quantity:1,discountMinor:100}],
  tender:{method:'cash',amountMinor:35000}
},pinCashier,409,reuseKey);

// Switch operator back to owner via PIN on the cashier's browser session.
import {exerciseWallet} from './wallet-smoke.mjs';
await exerciseWallet(req,owner,pinCashier,other,localCustomer.data.data.id,linkedShift.data.data.id,foreignCustomer.data.data.id);
const switched=await req('POST','/auth/pin-switch',{userId:owner.id,pin:'2468'},pinCashier);
assert.equal(switched.data.data.role,'owner');
const switchedSess={cookie:pinCashier.cookie,csrf:switched.data.data.csrfToken};

await req('POST','/register-sessions/'+linkedShift.data.data.id+'/drawer-open',{reason:'Make change'},switchedSess,201);
const shiftsList=await req('GET','/register-sessions?storeId='+owner.storeId,undefined,switchedSess);
assert.ok(shiftsList.data.data.length>=2);
const richReport=await req('GET','/reports/summary?storeId='+owner.storeId,undefined,switchedSess);
assert.ok(Array.isArray(richReport.data.data.byTender)&&richReport.data.data.byTender.length>=2);
assert.ok(Array.isArray(richReport.data.data.byDay)&&richReport.data.data.byDay.length>=1);
const cashierRep=await req('GET','/reports/cashiers?storeId='+owner.storeId,undefined,switchedSess);
assert.ok(cashierRep.data.data.length>=1);
// The audit feed orders equal-second writes by UUID. A later write can be on any page.
const auditRows=[],seenAuditIds=new Set();
let auditCursor=null;
do {
 const path='/audit-log?limit=10'+(auditCursor?'&cursor='+encodeURIComponent(auditCursor):'');
 const {data:{data:rows,page}}=await req('GET',path,undefined,switchedSess);
 assert.ok(rows.length<=10);
 for(const row of rows){
  assert.ok(!seenAuditIds.has(row.id),'Audit cursor repeated an event');
  seenAuditIds.add(row.id);
  auditRows.push(row);
 }
 auditCursor=page.cursor;
 assert.ok(!auditCursor||rows.length===10);
} while(auditCursor);
assert.equal(auditRows.filter(a=>a.action==='register.drawer_opened'&&a.targetId===linkedShift.data.data.id).length,1);
const customerAudit=auditRows.filter(a=>a.targetId===localCustomer.data.data.id&&a.action.startsWith('wallet.'));
const walletHistory=(await req('GET','/customers/'+localCustomer.data.data.id+'/wallet',undefined,switchedSess)).data.data;
assert.equal(customerAudit.length,walletHistory.revision,'One audit event per committed wallet movement');
assert.ok(customerAudit.some(a=>a.action==='wallet.return'&&JSON.parse(a.detailJson).shortfallPoints===10));
const boot=await req('GET','/pos/bootstrap?storeId='+owner.storeId,undefined,switchedSess);
assert.ok(boot.data.data.products.length>=1);

// COGS & Moving Weighted Average Cost end-to-end verification
const costImport=await req('POST','/catalog/imports',{
  dryRun:false,storeId:owner.storeId,
  rows:[{name:'CSV Costed '+trace,sku:'CSVCO-'+trace,priceMinor:12000,costMinor:4500,initialStock:4}]
},owner,201);
const csvCostVarId=costImport.data.data.created[0].variantId;
const invCsv=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
const csvBal=invCsv.data.data.find(r=>r.variantId===csvCostVarId);
assert.equal(csvBal.avgCostMinor,4500);
assert.equal(csvBal.totalCostMinor,18000);

const cogsProd=await req('POST','/products',{
  name:'COGS Coffee '+trace,sku:'COGS-'+trace,priceMinor:25000,costMinor:10000,taxRateBps:1800,taxMode:'exclusive',currency:'INR'
},owner,201);
const cogsVarId=cogsProd.data.data.variantId;
const poLanded=await req('POST','/purchase-orders',{
  storeId:owner.storeId,supplierId:supplier.data.data.id,
  shippingCostMinor:10000,otherCostMinor:0,landedAllocation:'by_quantity',
  items:[{variantId:cogsVarId,quantity:10,unitCostMinor:10000}]
},owner,201);
const poLandedId=poLanded.data.data.id,poLandedLineId=poLanded.data.data.items[0].id;
const poLandedGet=await req('GET','/purchase-orders/'+poLandedId,undefined,owner);
assert.equal(poLandedGet.data.data.items[0].landedUnitCostMinor,11000);

const recKeyA=crypto.randomUUID();
await req('POST','/purchase-orders/'+poLandedId+'/receive',{idempotencyKey:recKeyA,items:[{itemId:poLandedLineId,quantity:4}]},owner,201,recKeyA);
const invPart=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
assert.equal(invPart.data.data.find(r=>r.variantId===cogsVarId).totalCostMinor,44000);
const recKeyB=crypto.randomUUID();
await req('POST','/purchase-orders/'+poLandedId+'/receive',{idempotencyKey:recKeyB,items:[{itemId:poLandedLineId,quantity:6}]},owner,201,recKeyB);

const poBatch2=await req('POST','/purchase-orders',{
  storeId:owner.storeId,supplierId:supplier.data.data.id,
  items:[{variantId:cogsVarId,quantity:10,unitCostMinor:13000}]
},owner,201);
const recKeyC=crypto.randomUUID();
await req('POST','/purchase-orders/'+poBatch2.data.data.id+'/receive',{idempotencyKey:recKeyC,items:[{itemId:poBatch2.data.data.items[0].id,quantity:10}]},owner,201,recKeyC);
const invWac=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
const wacRow=invWac.data.data.find(r=>r.variantId===cogsVarId);
assert.equal(wacRow.quantity,20);
assert.equal(wacRow.avgCostMinor,12000);
assert.equal(wacRow.totalCostMinor,240000);

const cogsSaleKey=crypto.randomUUID();
const cogsSale=await req('POST','/checkout',{
  registerSessionId:linkedShift.data.data.id,idempotencyKey:cogsSaleKey,
  lines:[{variantId:cogsVarId,quantity:5}],
  tender:{method:'cash',amountMinor:147500}
},owner,201,cogsSaleKey);
const cogsSaleOrder=await req('GET','/orders/'+cogsSale.data.data.id,undefined,owner);
const cogsOrderLineId=cogsSaleOrder.data.data.items[0].id;
assert.equal(cogsSaleOrder.data.data.items[0].cogsTotalMinor,60000);

const cogsRetKey=crypto.randomUUID();
await req('POST','/orders/'+cogsSale.data.data.id+'/returns',{
  idempotencyKey:cogsRetKey,registerSessionId:linkedShift.data.data.id,
  reason:'Customer return restocked',method:'cash',
  items:[{orderItemId:cogsOrderLineId,quantity:2,restock:true}]
},owner,201,cogsRetKey);

const dmgKey=crypto.randomUUID();
await req('POST','/inventory/adjustments',{
  storeId:owner.storeId,variantId:cogsVarId,delta:-2,reason:'damaged'
},owner,201,dmgKey);

const sumBeforeReval=await req('GET','/reports/summary?storeId='+owner.storeId,undefined,owner);
assert.equal(sumBeforeReval.data.data.shrinkageMinor,24000);
assert.equal(sumBeforeReval.data.data.grossCogsMinor,72500);
assert.equal(sumBeforeReval.data.data.restockedCogsMinor,24000);
assert.equal(sumBeforeReval.data.data.netCogsMinor,48500);
assert.equal(sumBeforeReval.data.data.netRevenueExclTaxMinor,sumBeforeReval.data.data.netSalesMinor-sumBeforeReval.data.data.netTaxMinor);
assert.equal(sumBeforeReval.data.data.grossProfitMinor,sumBeforeReval.data.data.netRevenueExclTaxMinor-sumBeforeReval.data.data.netCogsMinor);

const prodRep=await req('GET','/reports/products?storeId='+owner.storeId,undefined,owner);
const cogsProdRow=prodRep.data.data.find(r=>r.variantId===cogsVarId);
assert.equal(cogsProdRow.cogsMinor,36000);

await req('POST','/inventory/revalue',{
  storeId:owner.storeId,variantId:cogsVarId,newUnitCostMinor:14000,reason:'Customs audit revaluation'
},owner,201);
const valRep=await req('GET','/reports/valuation?storeId='+owner.storeId,undefined,owner);
const valRow=valRep.data.data.rows.find(r=>r.variantId===cogsVarId);
assert.equal(valRow.onHand,15);
assert.equal(valRow.avgCostMinor,14000);
assert.equal(valRow.totalCostMinor,210000);
assert.equal(valRow.retailValueMinor,375000);
assert.equal(valRow.potentialProfitMinor,165000);
assert.equal(valRow.marginBps,4400);

const cashierCogsEmail='cogs-cashier-'+trace+'@storefront.test';
const cashierCogsInvite=await req('POST','/team/invitations',{email:cashierCogsEmail,role:'cashier'},owner,201);
const cogsCashier=authResult(await req('POST','/auth/invitations/accept',{
  email:cashierCogsEmail,token:cashierCogsInvite.data.data.devInvitationToken,password:'cogs-cashier-password-12345'
},undefined,201));
await req('GET','/reports/valuation?storeId='+owner.storeId,undefined,cogsCashier,403);
await req('POST','/inventory/revalue',{storeId:owner.storeId,variantId:cogsVarId,newUnitCostMinor:100,reason:'Blocked'},cogsCashier,403);
const cashierInv=await req('GET','/inventory?storeId='+owner.storeId,undefined,cogsCashier);
assert.equal(cashierInv.data.data.find(r=>r.variantId===cogsVarId).avgCostMinor,undefined);
const cashierMov=await req('GET','/inventory/movements?storeId='+owner.storeId,undefined,cogsCashier);
assert.equal(cashierMov.data.data[0].unitCostMinor,undefined);

// Multi-variant Excel/WooCommerce import, auto-category, ignore vs update SKU modes & stock increment idempotency
const multiBatch={
  dryRun:false,storeId:owner.storeId,existingSkuMode:'strict',
  products:[{
    name:'House Espresso '+trace,
    category:'Coffee Beans '+trace,
    brand:'Storefront Roasters',
    description:'Rich dark roast',
    variants:[
      {variantName:'250g',sku:'ESP-250-'+trace,unit:'bag',taxCode:'0901',priceMinor:25000,costMinor:12000,taxRateBps:500,taxMode:'exclusive',initialStock:10,lowStockThreshold:7},
      {variantName:'1kg',sku:'ESP-1KG-'+trace,unit:'bag',taxCode:'0901',priceMinor:85000,costMinor:42000,taxRateBps:500,taxMode:'exclusive',initialStock:4,lowStockThreshold:2}
    ]
  }]
};
const multiApplied=await req('POST','/catalog/imports',multiBatch,owner,201);
assert.equal(multiApplied.data.data.created.length,2);
assert.equal(new Set(multiApplied.data.data.created.map(x=>x.productId)).size,1);
assert.equal(multiApplied.data.data.categoriesCreated[0],'Coffee Beans '+trace);
const multiProdId=multiApplied.data.data.created[0].productId;
const multiProdGet=await req('GET','/products/'+multiProdId,undefined,owner);
assert.equal(multiProdGet.data.data.brand,'Storefront Roasters');
assert.equal(multiProdGet.data.data.description,'Rich dark roast');
assert.equal(multiProdGet.data.data.variants.length,2);
assert.equal(multiProdGet.data.data.variants[0].unit,'bag');
assert.equal(multiProdGet.data.data.variants[0].taxCode,'0901');
const multiVarId=multiProdGet.data.data.variants[0].id;
const multiInv1=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
const multiBal1=multiInv1.data.data.find(r=>r.variantId===multiVarId);
assert.equal(multiBal1.quantity,10);
assert.equal(multiBal1.lowStockThreshold,7);
assert.equal(multiBal1.avgCostMinor,12000);

// existingSkuMode: 'ignore' skips matched SKU and creates only net-new items
const ignorePayload={
  dryRun:false,storeId:owner.storeId,existingSkuMode:'ignore',
  products:[
    {name:'Ignored Espresso',variants:[{sku:'ESP-250-'+trace,priceMinor:99900,initialStock:50}]},
    {name:'Cold Brew '+trace,category:'Coffee Beans '+trace,variants:[{sku:'CB-1-'+trace,priceMinor:18000,initialStock:6}]}
  ]
};
const ignoreDry=await req('POST','/catalog/imports',{...ignorePayload,dryRun:true},owner,200);
assert.equal(ignoreDry.data.data.valid,true);
assert.equal(ignoreDry.data.data.skipped.length,1);
const ignoreApplied=await req('POST','/catalog/imports',ignorePayload,owner,201);
assert.equal(ignoreApplied.data.data.created.length,1);
assert.equal(ignoreApplied.data.data.skipped.length,1);

// existingSkuMode: 'update' updates price/details, increments stock cleanly via Moving WAC, and enforces idempotencyKey
const updKey=crypto.randomUUID();
const updatePayload={
  dryRun:false,storeId:owner.storeId,existingSkuMode:'update',stockMode:'add',idempotencyKey:updKey,
  products:[{
    name:'House Espresso Updated '+trace,brand:'Roasters Reserve',
    variants:[{
      variantName:'250g Pack',sku:'ESP-250-'+trace,unit:'pack',taxCode:'090121',
      priceMinor:28000,costMinor:15000,taxRateBps:500,taxMode:'exclusive',initialStock:10,lowStockThreshold:12
    }]
  }]
};
const updApplied=await req('POST','/catalog/imports',updatePayload,owner,201,updKey);
assert.equal(updApplied.data.data.updated.length,1);
const updReplay=await req('POST','/catalog/imports',updatePayload,owner,200,updKey);
assert.equal(updReplay.data.data.updated.length,1);
const multiProdAfter=await req('GET','/products/'+multiProdId,undefined,owner);
assert.equal(multiProdAfter.data.data.brand,'Roasters Reserve');
assert.equal(multiProdAfter.data.data.variants.find(v=>v.id===multiVarId).priceMinor,28000);
assert.equal(multiProdAfter.data.data.variants.find(v=>v.id===multiVarId).unit,'pack');
const multiInv2=await req('GET','/inventory?storeId='+owner.storeId,undefined,owner);
const multiBal2=multiInv2.data.data.find(r=>r.variantId===multiVarId);
assert.equal(multiBal2.quantity,20);
assert.equal(multiBal2.lowStockThreshold,12);
assert.equal(multiBal2.avgCostMinor,13500);

console.log('Storefront API smoke passed: session auth, CSRF, tenant boundaries, catalog, stock, concurrent checkout, order, return, cash reconciliation, COGS valuation and Excel/WooCommerce catalog import.');

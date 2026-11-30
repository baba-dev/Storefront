/**
 * Opt-in staging-only financial acceptance exercise in a PRE-PROVISIONED,
 * ISOLATED test organization. NOT run on a schedule or production.
 * Money here is synthetic cashier-attested cash, not real provider settlement.
 */
import assert from 'node:assert/strict';
const origin='https://pos.bababuilds.com';
const expected='EXPLICIT_SYNTHETIC_STAGING_CASH_ONLY';
const must=(name)=>{const v=process.env[name];if(!v)throw Error('Missing '+name);return v;};
async function main(){
 assert.equal(process.env.STAGING_FINANCIAL_APPROVAL,expected,
  'Manual financial approval phrase required');
 const email=must('STAGING_PROBE_EMAIL'),passwordKey=must('STAGING_PROBE_PASSWORD_KEY');
 const orgId=must('STAGING_PROBE_ORGANIZATION_ID');
 const registerId=must('STAGING_PROBE_REGISTER_ID');
 assert.match(orgId,/^[0-9a-f-]{36}$/i);
 assert.match(registerId,/^[0-9a-f-]{36}$/i);
 assert.match(passwordKey,/^[a-zA-Z0-9_-]{43}$/);
 let cookie='',csrf='';
 async function api(method,path,payload,expectedStatus=200,key){
  if(!/^\/(api\/health|api\/v1\/[a-z0-9\-\/]+)$/.test(path))
   throw Error('Unsafe synthetic path');
  const response=await fetch(origin+path,{
   method,redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{Accept:'application/json',Origin:origin,
    ...(payload?{'Content-Type':'application/json'}:{}),
    ...(cookie?{Cookie:cookie}:{}),
    ...(csrf?{'X-CSRF-Token':csrf}:{}),
    ...(key?{'Idempotency-Key':key}:{})},
   body:payload?JSON.stringify(payload):undefined
  });
  const body=await response.json();
  if(response.status!==expectedStatus)throw Error(method+' '+path+' returned '+response.status+
   ' (expected '+expectedStatus+'); review dedicated staging test ledger before rerun');
  const setCookie=response.headers.get('set-cookie');
  if(setCookie&&setCookie.includes('storefront_session='))
   cookie=setCookie.split(';')[0];
  return body.data??body;
 }
 const health=await api('GET','/api/health');
 assert.equal(health.status,'ok');assert.equal(health.database,'connected');
 const meta=await api('GET','/api/v1/meta');
 assert.equal(meta.service,'storefront');
 assert.equal(meta.runtimeEnvironment,'staging','Synthetic financial writes require staging APP_ENV');
 assert.equal(meta.productionReady,false);
 assert.equal(meta.integratedPaymentsEnabled,false);
 const login=await api('POST','/api/v1/auth/login',{email,passwordKey});
 assert.equal(login.organizationId,orgId,'Probe user must belong to dedicated staging-only organization');
 csrf=login.csrfToken;assert.ok(cookie&&csrf,'Authenticated staging session required');
 const organization=await api('GET','/api/v1/organization');
 assert.equal(organization.id,orgId,'Wrong organization identifier');
 assert.equal(organization.currency,'INR','Synthetic prices assume INR minor units');
 assert.ok(typeof organization.name==='string'&&organization.name.startsWith('STAGING SYNTHETIC '),
  'Not a dedicated STAGING SYNTHETIC test organization; no financial writes permitted');
 const registers=await api('GET','/api/v1/registers');
 assert.ok(Array.isArray(registers)&&registers.some(r=>r.id===registerId),
  'Dedicated synthetic register missing');
 const trace=crypto.randomUUID();
 const variant=await api('POST','/api/v1/products',{
  name:'STAGING TEST - automated financial reconciliation',
  sku:'OPS-'+trace.slice(0,12),priceMinor:2500,currency:'INR',taxRateBps:0
 },201);
 const stores=await api('GET','/api/v1/stores');
 const testRegister=registers.find(x=>x.id===registerId);
 const storeId=testRegister.storeId;
 assert.ok(stores.some(s=>s.id===storeId&&s.name.startsWith('STAGING SYNTHETIC ')),
  'Probe register must belong to a marked STAGING SYNTHETIC store');
 await api('POST','/api/v1/inventory/adjustments',{
  storeId,variantId:variant.variantId,delta:1,reason:'Staging synthetic test stock'
 },201);
 const opened=await api('POST','/api/v1/register-sessions/open',{
  registerId,openingCashMinor:5000
 },201);
 const shift=opened.id;
 const saleKey=crypto.randomUUID();
 const saleBody={registerSessionId:shift,idempotencyKey:saleKey,
  lines:[{variantId:variant.variantId,quantity:1}],
  tender:{method:'cash',amountMinor:2500}};
 const sale=await api('POST','/api/v1/checkout',saleBody,201,saleKey);
 const retry=await api('POST','/api/v1/checkout',saleBody,200,saleKey);
 assert.equal(retry.id,sale.id,'Checkout replay must not create second sale');
 const moveKey=crypto.randomUUID();
 const cashBody={idempotencyKey:moveKey,amountMinor:100,reason:'Staging test float adjustment'};
 const cash=await api('POST','/api/v1/register-sessions/'+shift+'/cash-movements',cashBody,201,moveKey);
 const same=await api('POST','/api/v1/register-sessions/'+shift+'/cash-movements',cashBody,200,moveKey);
 assert.equal(cash.id,same.id);
 const order=await api('GET','/api/v1/orders/'+sale.id);
 assert.equal(order.items.length,1);
 const refundKey=crypto.randomUUID();
 const refund={idempotencyKey:refundKey,registerSessionId:shift,method:'cash',
  reason:'Staging synthetic refund',
  items:[{orderItemId:order.items[0].id,quantity:1,restock:true}]};
 const returned=await api('POST','/api/v1/orders/'+sale.id+'/returns',refund,201,refundKey);
 assert.equal(returned.amountMinor,2500);
 const refundReplay=await api('POST','/api/v1/orders/'+sale.id+'/returns',refund,200,refundKey);
 assert.equal(refundReplay.id,returned.id);
 const closeKey=crypto.randomUUID();
 const closing={closingCashMinor:5100,notes:'Staging synthetic shift',idempotencyKey:closeKey};
 const closed=await api('POST','/api/v1/register-sessions/'+shift+'/close',closing,200,closeKey);
 const closedReplay=await api('POST','/api/v1/register-sessions/'+shift+'/close',closing,200,closeKey);
 assert.deepEqual(closedReplay,closed);
 const summary=await api('GET','/api/v1/register-sessions/'+shift+'/summary');
 assert.equal(summary.expectedCashMinor,5100);
 assert.equal(summary.cashDifferenceMinor,0);
 assert.equal(summary.closeAuditCount,1);
 assert.equal(summary.cashSnapshotDriftMinor,0);
 const ledger=await api('GET','/api/v1/register-sessions/'+shift+'/cash-movements');
 assert.equal(ledger.data?.length??ledger.length,1);
 console.log('PASS: dedicated staging merchant sale/refund/drawer/close/idempotency/ledger verified');
 console.log('Synthetic identifiers:',{organizationId:orgId,shiftId:shift,
  orderId:sale.id}); // IDs only; never credentials
}
main().catch(err=>{console.error('STAGING FINANCIAL ACCEPTANCE FAILED:',err.message);
 console.error('Inspect dedicated synthetic tenant; do not blindly retry after an uncertain write.');
 process.exitCode=1;});

import {expect,request as newRequest,test as baseTest,type APIRequestContext} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

// This suite provisions several distinct disposable merchants. Give each test
// request context a synthetic LOCAL client IP so the actual signup anti-abuse
// limit (6 signups/15 min/IP) stays enabled and is not weakened for testing.
// These headers are used only against the isolated localhost Wrangler Worker.
const test=baseTest.extend<{request:APIRequestContext}>({
 request:async({},use)=>{
  const sample=crypto.randomUUID().replaceAll('-','');
  const ip='198.18.'+Number.parseInt(sample.slice(0,2),16)+'.'+Number.parseInt(sample.slice(2,4),16);
  const context=await newRequest.newContext({
   baseURL:'http://localhost:8787',extraHTTPHeaders:{'cf-connecting-ip':ip}
  });
  try{await use(context);}finally{await context.dispose();}
 }
});

type Receipt={data:{id:string;amountMinor:number;reason:string}};
type Summary={data:{expectedCashMinor:number;cashDifferenceMinor:number;session:{closedAt:number|null}}};
const path=(s:string)=>'/register-sessions/'+s+'/cash-movements';
const keyBody=(amountMinor:number,reason:string,idempotencyKey=crypto.randomUUID())=>({
 idempotencyKey,amountMinor,reason
});

test.describe('PR-H register cash integrity — real Worker + D1',()=>{
 test('matching request key is mandatory; replay returns the identical movement once',async({request})=>{
  const m=await registerMerchant(request,'Cash Key Replays'),shift=await openRegister(request,m,10000);
  const body=keyBody(-3000,'Bank deposit');
  const missing=await post<{error:{code:string}}>(request,path(shift),body,m,422);
  expect(missing.error.code).toBe('IDEMPOTENCY_REQUIRED');
  const mismatched=await post<{error:{code:string}}>(request,path(shift),body,m,422,crypto.randomUUID());
  expect(mismatched.error.code).toBe('IDEMPOTENCY_REQUIRED');
  const created=await post<Receipt>(request,path(shift),body,m,201,body.idempotencyKey);
  const replay=await post<Receipt>(request,path(shift),body,m,200,body.idempotencyKey);
  expect(replay.data).toEqual(created.data);
  const altered=await post<{error:{code:string}}>(request,path(shift),
   {...body,amountMinor:-5000},m,409,body.idempotencyKey);
  expect(altered.error.code).toBe('DUPLICATE_IDEMPOTENCY_CONFLICT');
  const after=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(after.data.expectedCashMinor).toBe(7000);
 });

 test('cash withdrawal may not exceed current drawer and rejected requests create no movement',async({request})=>{
  const m=await registerMerchant(request,'Drawer Underflow'),shift=await openRegister(request,m,5000);
  const bad=keyBody(-5001,'Cash drop exceeding float');
  const denied=await post<{error:{code:string}}>(request,path(shift),bad,m,409,bad.idempotencyKey);
  expect(denied.error.code).toBe('INSUFFICIENT_DRAWER_CASH');
  const max=keyBody(-5000,'Exact float bank deposit');
  await post(request,path(shift),max,m,201,max.idempotencyKey);
  const next=keyBody(-1,'Cash drop after empty drawer');
  const deniedAgain=await post<{error:{code:string}}>(request,path(shift),next,m,409,next.idempotencyKey);
  expect(deniedAgain.error.code).toBe('INSUFFICIENT_DRAWER_CASH');
  const sum=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(sum.data.expectedCashMinor).toBe(0);
 });

 test('lost close response is safe to replay; committed cash snapshot cannot change',async({request})=>{
  const m=await registerMerchant(request,'Idempotent Close'),shift=await openRegister(request,m,10000);
  const move=keyBody(1200,'Added cash float');
  await post(request,path(shift),move,m,201,move.idempotencyKey);
  const closeKey=crypto.randomUUID(),closeBody={
   closingCashMinor:11200,notes:'Drawer counted by manager',idempotencyKey:closeKey
  };
  const first=await post<{data:{id:string;closedAt:number;closingCashMinor:number}}>(
   request,'/register-sessions/'+shift+'/close',closeBody,m,200,closeKey);
  const repeat=await post<{data:{id:string;closedAt:number;closingCashMinor:number}}>(
   request,'/register-sessions/'+shift+'/close',closeBody,m,200,closeKey);
  expect(repeat.data).toEqual(first.data);
  const edited=await post<{error:{code:string}}>(request,'/register-sessions/'+shift+'/close',
   {...closeBody,closingCashMinor:9999},m,409,closeKey);
  expect(edited.error.code).toBe('DUPLICATE_IDEMPOTENCY_CONFLICT');
  const secondKey=crypto.randomUUID();
  const second=await post<{error:{code:string}}>(request,'/register-sessions/'+shift+'/close',
   {...closeBody,idempotencyKey:secondKey},m,409,secondKey);
  expect(second.error.code).toBe('SESSION_CLOSED');
  const afterClose=keyBody(99,'Should never reach drawer');
  const denied=await post<{error:{code:string}}>(request,path(shift),afterClose,m,409,afterClose.idempotencyKey);
  expect(denied.error.code).toBe('SESSION_CLOSED');
  // The original cash receipt remains recoverable even after shift closing.
  const moneyReplay=await post<Receipt>(request,path(shift),move,m,200,move.idempotencyKey);
  expect(moneyReplay.data.amountMinor).toBe(1200);
  const sum=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(sum.data).toMatchObject({expectedCashMinor:11200,cashDifferenceMinor:0,closeAuditCount:1,cashSnapshotDriftMinor:0});
 });

 test('competing cash movement and shift close create a consistent immutable snapshot',async({request})=>{
  const m=await registerMerchant(request,'Concurrent Cash'),shift=await openRegister(request,m,10000);
  const move=keyBody(700,'Cash added during closing');
  const closeKey=crypto.randomUUID(),closing={closingCashMinor:10000,idempotencyKey:closeKey};
  const [a,b]=await Promise.all([
   request.post('/api/v1'+path(shift),{
    data:move,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':move.idempotencyKey}
   }),
   request.post('/api/v1/register-sessions/'+shift+'/close',{
    data:closing,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':closeKey}
   })
  ]);
  expect(b.status(),await b.text()).toBe(200);
  expect([201,409]).toContain(a.status());
  if(a.status()===409)expect((await a.json()).error.code).toBe('SESSION_CLOSED');
  const sum=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(sum.data).toMatchObject({
   expectedCashMinor:a.status()===201?10700:10000,
   cashDifferenceMinor:a.status()===201?-700:0
  });
  const retry=await post<{data:{id:string;closedAt:number;closingCashMinor:number}}>(
   request,'/register-sessions/'+shift+'/close',closing,m,200,closeKey);
  expect(retry.data.closingCashMinor).toBe(10000);
  const reviewed=await get<{data:{closeAuditCount:number}}>(request,'/register-sessions/'+shift+'/summary');
  expect(reviewed.data.closeAuditCount).toBe(1);
 });


 test('cash refund must not overdraw the same drawer after a bank drop',async({request})=>{
  const m=await registerMerchant(request,'Refund Liquidity');
  const v=await createStockedVariant(request,m,1),shift=await openRegister(request,m,0);
  const saleBody=checkoutPayload(shift,v),sold=await post<{data:{id:string}}>(
   request,'/checkout',saleBody,m,201,saleBody.idempotencyKey);
  const saleDetails=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sold.data.id);
  const lineId=saleDetails.data.items[0]!.id;
  const bankDrop=keyBody(-1000,'Deposit proceeds at bank');
  await post(request,path(shift),bankDrop,m,201,bankDrop.idempotencyKey);
  const attemptKey=crypto.randomUUID(),cashRefund={
   idempotencyKey:attemptKey,registerSessionId:shift,method:'cash',
   reason:'Customer returned the product',
   items:[{orderItemId:lineId,quantity:1,restock:true}]
  };
  const blocked=await post<{error:{code:string}}>(request,
   '/orders/'+sold.data.id+'/returns',cashRefund,m,409,attemptKey);
  expect(blocked.error.code).toBe('INSUFFICIENT_DRAWER_CASH');
  const unmodified=await get<{data:{status:string;items:Array<{returnedQuantity:number}>}}>(
   request,'/orders/'+sold.data.id);
  expect(unmodified.data.status).toBe('completed');
  expect(unmodified.data.items[0]!.returnedQuantity).toBe(0);
  const before=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(before.data.expectedCashMinor).toBe(1500);
  const cashIn=keyBody(1000,'Refund cash float supplied');
  await post(request,path(shift),cashIn,m,201,cashIn.idempotencyKey);
  await post(request,'/orders/'+sold.data.id+'/returns',cashRefund,m,201,attemptKey);
  const after=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(after.data.expectedCashMinor).toBe(0);
 });

 test('parallel cash refund and bank deposit cannot together overdraw the drawer',async({request})=>{
  const m=await registerMerchant(request,'Refund Cash Race');
  const v=await createStockedVariant(request,m,1),shift=await openRegister(request,m,1000);
  const body=checkoutPayload(shift,v),sold=await post<{data:{id:string}}>(
   request,'/checkout',body,m,201,body.idempotencyKey);
  const detail=await get<{data:{items:Array<{id:string}>}}>(request,'/orders/'+sold.data.id);
  const refundKey=crypto.randomUUID(),refund={
   idempotencyKey:refundKey,registerSessionId:shift,method:'cash',
   reason:'Customer refund against drawer',
   items:[{orderItemId:detail.data.items[0]!.id,quantity:1,restock:true}]
  };
  const drop=keyBody(-2000,'Simultaneous bank deposit');
  const [a,b]=await Promise.all([
   request.post('/api/v1/orders/'+sold.data.id+'/returns',{
    data:refund,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':refundKey}
   }),
   request.post('/api/v1'+path(shift),{
    data:drop,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':drop.idempotencyKey}
   })
  ]);
  expect([a.status(),b.status()].sort()).toEqual([201,409]);
  const rejected=a.status()===409?a:b;
  expect((await rejected.json()).error.code).toBe('INSUFFICIENT_DRAWER_CASH');
  const summary=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect([1000,1500]).toContain(summary.data.expectedCashMinor);
 });

 test('parallel requests with the same cash key create just one ledger movement',async({request})=>{
  const m=await registerMerchant(request,'Parallel Duplicate Cash'),shift=await openRegister(request,m,100);
  const body=keyBody(500,'Manager authorized float');
  const send=()=>request.post('/api/v1'+path(shift),{
   data:body,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':body.idempotencyKey}
  });
  const [a,b]=await Promise.all([send(),send()]);
  expect([a.status(),b.status()].sort()).toEqual([200,201]);
  const receipts=await Promise.all([a.json(),b.json()]);
  expect(receipts[0].data.id).toBe(receipts[1].data.id);
  const sum=await get<Summary>(request,'/register-sessions/'+shift+'/summary');
  expect(sum.data.expectedCashMinor).toBe(600);
  expect(sum.data.cashMovementCount).toBe(1);
 });


 test('manager movement ledger is itemized, cursor-stable and tenant-scoped',async({request})=>{
  const m=await registerMerchant(request,'Ledger Pagination'),shift=await openRegister(request,m,2000);
  const totals=[100,200,-100,300];
  for(const [i,amountMinor] of totals.entries()){
   const requestBody=keyBody(amountMinor,'Cash movement entry '+i);
   await post(request,path(shift),requestBody,m,201,requestBody.idempotencyKey);
  }
  type Ledger={data:Array<{id:string;amountMinor:number;reason:string;
   actorId:string;idempotencyKey:string|null;createdAt:number}>;page:{cursor:string|null}};
  const first=await get<Ledger>(request,path(shift)+'?limit=2');
  expect(first.data).toHaveLength(2);
  expect(first.page.cursor).toBeTruthy();
  const second=await get<Ledger>(request,path(shift)+'?limit=2&cursor='+encodeURIComponent(first.page.cursor!));
  expect(second.data).toHaveLength(2);
  expect(second.page.cursor).toBeNull();
  const items=[...first.data,...second.data];
  expect(new Set(items.map(x=>x.id)).size).toBe(4);
  expect(items.map(x=>x.amountMinor).sort((a,b)=>a-b)).toEqual([...totals].sort((a,b)=>a-b));
  for(const row of items){
   expect(row.actorId).toBe(m.id);
   expect(row.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);
   expect(row.createdAt).toBeGreaterThan(0);
  }
  const invalid=await get<{error:{code:string}}>(request,
   path(shift)+'?cursor=broken',422);
  expect(invalid.error.code).toBe('VALIDATION_ERROR');
  const foreign=await newRequest.newContext({baseURL:'http://localhost:8787'});
  try{
   await registerMerchant(foreign,'Ledger Isolation');
   const denial=await get<{error:{code:string}}>(foreign,path(shift),404);
   expect(denial.error.code).toBe('NOT_FOUND');
  }finally{await foreign.dispose();}
 });

 test('cash key and register scope are tenant-isolated',async({request})=>{
  const owner=await registerMerchant(request,'Cash Owner'),shift=await openRegister(request,owner);
  const body=keyBody(100,'Drawer topup');
  const first=await post<Receipt>(request,path(shift),body,owner,201,body.idempotencyKey);
  const foreign=await newRequest.newContext({baseURL:'http://localhost:8787'});
  try{
   const m=await registerMerchant(foreign,'Cash Intruder');
   const inaccessible=await post<{error:{code:string}}>(foreign,path(shift),body,m,409,body.idempotencyKey);
   expect(inaccessible.error.code).toBe('SESSION_CLOSED');
   const theirShift=await openRegister(foreign,m);
   const separate=await post<Receipt>(foreign,path(theirShift),body,m,201,body.idempotencyKey);
   expect(separate.data.id).not.toBe(first.data.id);
  }finally{await foreign.dispose();}
 });
});

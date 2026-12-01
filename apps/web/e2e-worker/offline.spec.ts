import {expect,request as newRequest,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

test('offline cash recovery is manager-only, idempotent and cannot mutate money or stock',async({request})=>{
 const owner=await registerMerchant(request,'Offline Review Audit');
 const variant=await createStockedVariant(request,owner,3);
 const shift=await openRegister(request,owner,10000);
 const original=checkoutPayload(shift,variant);
 const paid=await post<{data:{id:string}}>(request,'/checkout',original,owner,201,original.idempotencyKey);
 const beforeStock=await get<{data:Array<{variantId:string;quantity:number}>}>(
  request,'/inventory?storeId='+owner.storeId);
 const beforeOrders=await get<{data:Array<{id:string}>}>(request,
  '/orders?storeId='+owner.storeId);
 const alreadyPaid=await post<{error:{code:string}}>(request,'/offline-recovery/reviews',{
  idempotencyKey:original.idempotencyKey,storeId:owner.storeId,registerSessionId:shift,
  resolution:'cash_not_taken',note:'This is disallowed since the server recorded payment.'
 },owner,409);
 expect(alreadyPaid.error.code).toBe('ORDER_ALREADY_RECORDED');
 const key=crypto.randomUUID();
 const body={idempotencyKey:key,storeId:owner.storeId,registerSessionId:shift,
  resolution:'cash_not_taken',note:'Customer did not tender cash before the network outage.'};
 const created=await post<{data:{id:string;alreadyReviewed:boolean}}>(
  request,'/offline-recovery/reviews',body,owner,201);
 expect(created.data.alreadyReviewed).toBe(false);
 // The manager returned/settled this cash and recorded a permanent decision.
 // Any delayed offline checkout with the SAME UUID must now be rejected in D1,
 // even if the old browser subsequently reconnects and replays that payload.
 const late=checkoutPayload(shift,variant,1,key);
 const rejectedLate=await post<{error:{code:string}}>(request,'/checkout',late,owner,409,key);
 expect(rejectedLate.error.code).toBe('OFFLINE_PAYMENT_ALREADY_REVIEWED');
 const replay=await post<{data:{id:string;alreadyReviewed:boolean}}>(
  request,'/offline-recovery/reviews',body,owner,200);
 expect(replay.data).toMatchObject({id:created.data.id,alreadyReviewed:true});
 const conflict=await post<{error:{code:string}}>(request,'/offline-recovery/reviews',
  {...body,note:'Customer later tendered the cash.'},owner,409);
 expect(conflict.error.code).toBe('RECOVERY_REVIEW_CONFLICT');
 const stockAfter=await get<{data:Array<{variantId:string;quantity:number}>}>(
  request,'/inventory?storeId='+owner.storeId);
 const ordersAfter=await get<{data:Array<{id:string}>}>(request,
  '/orders?storeId='+owner.storeId);
 expect(stockAfter.data).toEqual(beforeStock.data);
 expect(ordersAfter.data.map(x=>x.id)).toEqual(beforeOrders.data.map(x=>x.id));
 expect(ordersAfter.data.some(x=>x.id===paid.data.id)).toBe(true);
});

test('offline recovery rejects cashier roles, foreign shifts, missing replacement orders',async({request})=>{
 const owner=await registerMerchant(request,'Offline Tenant Boundaries');
 const shift=await openRegister(request,owner);
 const email='recovery-cashier-'+crypto.randomUUID().slice(0,8)+'@storefront.test';
 const invite=await post<{data:{devInvitationToken:string}}>(request,'/team/invitations',
  {email,role:'cashier'},owner,201);
 const cashier=await newRequest.newContext({baseURL:'http://localhost:8787'});
 const outsider=await newRequest.newContext({baseURL:'http://localhost:8787'});
 try{
  const accepted=await cashier.post('/api/v1/auth/invitations/accept',{
   data:{email,token:invite.data.devInvitationToken,password:'cashier-test-password-2026'}
  });
  expect(accepted.status(),await accepted.text()).toBe(201);
  const csrf=(await accepted.json()).data.csrfToken as string;
  const attempt={idempotencyKey:crypto.randomUUID(),storeId:owner.storeId,registerSessionId:shift,
   resolution:'cash_refunded',note:'Customer was refunded manually and receipt was signed.'};
  const denied=await cashier.post('/api/v1/offline-recovery/reviews',{
   data:attempt,headers:{'x-csrf-token':csrf}
  });
  expect(denied.status()).toBe(403);
  const other=await registerMerchant(outsider,'Foreign Recovery');
  const foreign=await outsider.post('/api/v1/offline-recovery/reviews',{
   data:attempt,headers:{'x-csrf-token':other.csrfToken}
  });
  expect(foreign.status()).toBe(404);
  const missing=await post<{error:{code:string}}>(request,'/offline-recovery/reviews',
   {...attempt,idempotencyKey:crypto.randomUUID(),resolution:'handled_in_another_order',
    orderId:crypto.randomUUID()},owner,404);
  expect(missing.error.code).toBe('NOT_FOUND');
  const invalid=await post<{error:{code:string}}>(request,'/offline-recovery/reviews',
   {...attempt,idempotencyKey:crypto.randomUUID(),resolution:'handled_in_another_order'},
   owner,422);
  expect(invalid.error.code).toBe('ORDER_REQUIRED');
 }finally{await cashier.dispose();await outsider.dispose();}
});

test('offline cash is provisional and recovers into one confirmed real D1 order',async({page})=>{
 const m=await registerMerchant(page.request,'Offline Cash Journey');
 const variant=await createStockedVariant(page.request,m,2);
 await openRegister(page.request,m);
 await page.goto('/pos');
 const item=page.getByRole('button',{name:/Worker Checkout Product/});
 await expect(item).toBeVisible();
 await item.click();
 await page.getByTestId('pay').click();
 const charge=page.getByTestId('charge');
 await page.context().setOffline(true);
 await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
 await expect(page.getByText(/Split, card and UPI payments cannot be accepted offline/)).toBeVisible();
 await expect(charge).toBeDisabled();
 const consent=page.getByRole('checkbox',{name:/I have received this cash/});
 await consent.check();
 await expect(charge).toBeEnabled();
 await charge.click();
 await expect(page.getByRole('heading',{name:/Saved on this device only/})).toBeVisible();
 await expect(page.getByText(/not recorded by the server/).first()).toBeVisible();
 await page.getByRole('button',{name:'Start next sale'}).click();
 await expect(page.getByRole('button',{name:/Review recovery queue/})).toBeVisible();
 // Reconnect for app shell reload but block checkout replay: queued cash must
 // survive a browser refresh and remain explicitly unconfirmed.
 await page.route('**/api/v1/checkout',route=>route.abort('failed'));
 await page.context().setOffline(false);
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await page.reload();
 await expect(page.getByRole('button',{name:/Review recovery queue/})).toBeVisible();
 // No artificial "online" event here: the browser may consider itself
 // online while the service was briefly unreachable. Public health probing
 // must restore reachability and let the scoped replay confirm the order.
 await page.unroute('**/api/v1/checkout');
 // Reload closes the modal; do not wait for a dialog that no longer exists.
 await expect(page.getByText(/Recovered sales history/)).toBeVisible({timeout:35000});
 const orders=await get<{data:Array<{id:string}>}>(page.request,'/orders?storeId='+m.storeId);
 expect(orders.data).toHaveLength(1);
 const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(
  page.request,'/inventory?storeId='+m.storeId);
 expect(stock.data.find(x=>x.variantId===variant)?.quantity).toBe(1);
});


test('two cashiers reconnecting with one item cannot both reserve the same stock',async({request})=>{
 const owner=await registerMerchant(request,'Competing Offline Devices');
 const variant=await createStockedVariant(request,owner,1);
 const shift=await openRegister(request,owner);
 const key1=crypto.randomUUID(),key2=crypto.randomUUID();
 const send=(key:string)=>request.post('/api/v1/checkout',{
  data:checkoutPayload(shift,variant,1,key),
  headers:{'x-csrf-token':owner.csrfToken,'idempotency-key':key}
 });
 const responses=await Promise.all([send(key1),send(key2)]);
 expect(responses.map(r=>r.status()).sort()).toEqual([201,409]);
 const committed=responses.find(r=>r.status()===201)!;
 const id=(await committed.json()).data.id as string;
 const row=await get<{data:Array<{id:string}>}>(request,'/orders?storeId='+owner.storeId);
 expect(row.data).toHaveLength(1);
 expect(row.data[0]?.id).toBe(id);
 const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(
  request,'/inventory?storeId='+owner.storeId);
 expect(stock.data.find(r=>r.variantId===variant)?.quantity).toBe(0);
 const replay=await send(responses[0]!.status()===201?key1:key2);
 expect(replay.status()).toBe(200);
 expect((await replay.json()).data.id).toBe(id);
});

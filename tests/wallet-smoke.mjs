import assert from 'node:assert/strict';

export async function exerciseWallet(req,owner,cashier,other,customerId,registerSessionId,foreignId){
 const path='/customers/'+customerId+'/wallet', storeId=owner.storeId;
 const read=async(session=owner)=>(await req('GET',path,undefined,session)).data.data;
 await req('GET',path,undefined,other,404);
 const rules={enabled:true,pointsPerMajorUnit:1,redeemValueMinorPerPoint:10,minRedeemPoints:1};
 await req('PUT','/loyalty',rules,cashier,403);
 await req('PUT','/loyalty',rules,owner);
 const key=()=>crypto.randomUUID();
 const adjust=(body,expected,who=owner)=>req('POST',path+'/adjustments',body,who,expected,body.idempotencyKey);
 const issue={idempotencyKey:key(),revision:0,storeId,unit:'credit',delta:1000,reason:'Opening credit',pin:'2468'};
 await adjust(issue,403,cashier);
 await adjust({...issue,pin:'4321'},403);
 await adjust(issue,201);
 await adjust(issue,200);
 await adjust({...issue,delta:2000},409);
 await adjust({...issue,idempotencyKey:key()},409);
 await adjust({...issue,idempotencyKey:key(),revision:1,unit:'points',delta:20},201);
 assert.equal((await read(cashier)).entries.length,0);
 const stock=async()=>{
  const {variantId}=(await req('POST','/products',{name:'Shirt '+key(),priceMinor:1000,currency:'INR',taxRateBps:0},owner,201)).data.data;
  await req('POST','/inventory/adjustments',{storeId,variantId,delta:10,reason:'Wallet test'},owner,201);
  return variantId;
 };
 const variantId=await stock();
 const quote=async body=>(await req('POST','/checkout/quote',body,owner)).data.data;
 const pay=(body,expected)=>req('POST','/checkout',body,owner,expected,body.idempotencyKey);
 const cart={registerSessionId,customerId,lines:[{variantId,quantity:2}],loyaltyRedeemPoints:10,
  tenders:[{method:'store_credit',amountMinor:500},{method:'cash',amountMinor:1400}],idempotencyKey:key()};
 const summary=async()=>(await req('GET','/register-sessions/'+registerSessionId+'/summary',undefined,owner)).data.data;
 const opening=(await summary()).expectedCashMinor;
 const verified=await quote(cart);
 assert.equal(verified.earnedPoints,14);
 const body={...cart,quoteToken:verified.quoteToken,expectedPayableMinor:1900};
 await pay({...body,quoteToken:undefined},422);
 await pay({...body,provisional:true},422);
 await pay({...body,loyaltyRedeemPoints:9},409);
 await req('POST','/checkout/quote',{...cart,customerId:undefined},owner,422);
 await req('POST','/checkout/quote',{...cart,customerId:foreignId},owner,404);
 await req('POST','/customers/'+foreignId+'/wallet/adjustments',{...issue,idempotencyKey:cart.idempotencyKey},owner,404,cart.idempotencyKey);
 await pay({...body,tenders:[{method:'store_credit',amountMinor:400},{method:'cash',amountMinor:1500}]},409);
 const sale=(await pay(body,201)).data.data;
 assert.equal((await pay(body,200)).data.data.id,sale.id);
 await pay({...body,loyaltyRedeemPoints:9},409);
 const orderPath='/orders/'+sale.id;
 const receipt=(await req('GET',orderPath+'/receipt',undefined,owner)).data.data.order;
 assert.equal(receipt.loyaltyBalance,24);
 assert.equal(receipt.storeCreditBalanceMinor,500);
 const share=(await req('POST',orderPath+'/receipt-shares',{kind:'standard',id:key()},owner)).data.data;
 const publicReceipt=(await req('POST','/receipt-shares/redeem',{token:share.token})).data.data;
 assert.doesNotMatch(JSON.stringify(publicReceipt),/loyalty|creditBalance|customerId|wallet/i);
 const order=(await req('GET',orderPath,undefined,owner)).data.data;
 assert.equal((await read()).points,24);
 assert.equal((await read()).creditMinor,500);
 const items=[{orderItemId:order.items[0].id,quantity:1,restock:true}];
 const refund=(body,expected)=>req('POST',orderPath+'/returns',body,owner,expected,body.idempotencyKey);
 const split=(await req('POST',orderPath+'/return-quote',{items},owner)).data.data;
 const ret={idempotencyKey:key(),registerSessionId,items,reason:'Partial return',expectedRefundMinor:950};
 await refund({...ret,method:'cash'},422);
 await refund({...ret,method:'original',expectedPayouts:split.payouts},201);
 assert.equal((await read()).points,22);
 assert.equal((await read()).creditMinor,750);
 const second={...ret,idempotencyKey:key(),method:'store_credit'};
 assert.equal((await summary()).expectedCashMinor,opening+700);
 await refund({...second,expectedRefundMinor:1000},409);
 await refund(second,201);
 await refund(second,200);
 assert.equal((await read()).points,20);
 assert.equal((await read()).creditMinor,1700);
 // Separate stock and keys. Only the customer revision is shared.
 const attempts=await Promise.all([variantId,await stock()].map(async id=>{
  const cart={registerSessionId,customerId,lines:[{variantId:id,quantity:1}],
   tenders:[{method:'store_credit',amountMinor:1000}],idempotencyKey:key()};
  return {...cart,quoteToken:(await quote(cart)).quoteToken,expectedPayableMinor:1000};
 }));
 const race=await Promise.all(attempts.map(c=>pay(c,null)));
 assert.equal(race.filter(r=>r.data.data?.id).length,1,JSON.stringify(race));
 assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
 assert.match(race.find(r=>r.status===409).data.error.code,/^(INSUFFICIENT_STORE_CREDIT|WALLET_CHANGED|QUOTE_CHANGED)$/);
 assert.equal((await read()).creditMinor,700);
 const report=(await req('GET','/reports/credit-liability',undefined,owner)).data.data;
 assert.equal(report.outstandingMinor,700);
 assert.equal(report.issuedMinor,2200);
 assert.equal(report.spentMinor,1500);
 const shift=await summary();
 assert.equal(shift.expectedCashMinor,opening+700);
 assert.equal(shift.payments.find(p=>p.method==='store_credit').amountMinor,1500);
 const cashCart={customerId,registerSessionId,lines:[{variantId,quantity:1}],idempotencyKey:key()};
 const sale2=(await pay({...cashCart,tender:{method:'cash',amountMinor:1000}},201)).data.data;
 const salePath='/orders/'+sale2.id;
 const item=(await req('GET',salePath,undefined,owner)).data.data.items[0];
 const next={...cashCart,idempotencyKey:key()};
 const exchange={idempotencyKey:next.idempotencyKey,refundToCredit:true,reason:'Exchange to credit',
  items:[{orderItemId:item.id,quantity:1,restock:true}],expectedRefundMinor:1000,
  expectedPayouts:[{method:'store_credit',amountMinor:1000}],settlementConfirmed:true,
  replacement:{...next,quoteToken:(await quote(next)).quoteToken,tenders:[{method:'cash',amountMinor:1000}],expectedPayableMinor:1000}};
 const exchangeCall=(body,status)=>req('POST',salePath+'/exchanges',body,owner,status,body.idempotencyKey);
 await exchangeCall({...exchange,expectedPayouts:[{method:'cash',amountMinor:1000}]},409);
 const exchanged=(await exchangeCall(exchange,201)).data.data;
 await exchangeCall(exchange,200);
 assert.equal((await read()).points,30);
 assert.equal((await read()).creditMinor,1700);
 assert.equal((await summary()).expectedCashMinor,opening+2700);
 // Simulate points used elsewhere before the replacement is itself returned.
 await adjust({...issue,idempotencyKey:key(),revision:(await read()).revision,unit:'points',delta:-30},201);
 const replacedPath='/orders/'+exchanged.replacement.id;
 const replaced=(await req('GET',replacedPath,undefined,owner)).data.data;
 const returnKey=key();
 const finalReturn=(await req('POST',replacedPath+'/returns',{method:'cash',registerSessionId,
  reason:'Return replacement',idempotencyKey:returnKey,items:[{orderItemId:replaced.items[0].id,quantity:1,restock:true}]
 },owner,201,returnKey)).data.data;
 assert.equal((await read()).points,0);
 const flagged=(await req('GET','/reports/credit-liability',undefined,owner)).data.data;
 assert.equal(flagged.shortfalls,1);
 assert.equal(flagged.exceptions[0].refundId,finalReturn.id);
 assert.equal(flagged.exceptions[0].points,10);
 await req('PUT','/loyalty',{...rules,enabled:false},owner);
 console.log('Customer wallet, split refunds and concurrent credit passed.');
}

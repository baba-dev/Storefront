import assert from 'node:assert/strict';

export async function exerciseWallet(req,owner,cashier,other,customerId,registerSessionId){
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
  const {variantId}=(await req('POST','/products',{name:'Wallet '+key(),priceMinor:1000,currency:'INR',taxRateBps:0},owner,201)).data.data;
  await req('POST','/inventory/adjustments',{storeId,variantId,delta:10,reason:'Wallet test'},owner,201);
  return variantId;
 };
 const variantId=await stock();
 const quote=async body=>(await req('POST','/checkout/quote',body,owner)).data.data;
 const pay=(body,expected)=>req('POST','/checkout',body,owner,expected,body.idempotencyKey);
 const cart={registerSessionId,customerId,lines:[{variantId,quantity:2}],loyaltyRedeemPoints:10,
  tenders:[{method:'store_credit',amountMinor:500},{method:'cash',amountMinor:1400}],idempotencyKey:key()};
 const verified=await quote(cart);
 assert.equal(verified.earnedPoints,14);
 const body={...cart,quoteToken:verified.quoteToken,expectedPayableMinor:1900};
 await pay({...body,quoteToken:undefined},422);
 await pay({...body,tenders:[{method:'store_credit',amountMinor:400},{method:'cash',amountMinor:1500}]},409);
 const sale=(await pay(body,201)).data.data;
 assert.equal((await pay(body,200)).data.data.id,sale.id);
 const orderPath='/orders/'+sale.id;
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
 assert.equal((await read()).creditMinor,700);
 const report=(await req('GET','/reports/credit-liability',undefined,owner)).data.data;
 assert.equal(report.outstandingMinor,700);
 assert.equal(report.issuedMinor,2200);
 assert.equal(report.spentMinor,1500);
 await req('PUT','/loyalty',{...rules,enabled:false},owner);
 console.log('Customer wallet, split refunds and concurrent credit passed.');
}

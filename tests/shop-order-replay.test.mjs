// Drives the real Hono app in process against the real migrations, so another request can be placed at an exact
// point inside a running one. The Worker specs cannot hold that window open.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
const LOAD_LINES=/LEFT JOIN stock_balances/,READ_SHOP=/FROM shop_settings WHERE enabled=1/,THROTTLE=/INTO auth_attempts/;
const order=(quantity=1)=>({idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity}],fulfilment:'pickup',paymentPreference:'cod',
 customer:{name:'Asha',phone:'9876543210'}});
// The twin commits while the first request is at `at`; both must then report the one order.
async function assertSameOrder(s,body,at,afterTwin=()=>{}){
 let twin;
 s.before(at,async()=>{twin=await s.post(body,'twin');afterTwin();});
 const reply=await s.post(body);
 assert.equal(s.pending(),0,'the race was not reached');
 assert.equal(twin.status,201,JSON.stringify(twin));
 assert.equal(reply.status,200,JSON.stringify(reply));
 assert.deepEqual(reply.data,twin.data);
 assert.equal(s.orders(),1);
}
test('retry gets its own order when that order took the last stock',async()=>{
 const s=shop({stock:2});await assertSameOrder(s,order(2),LOAD_LINES);assert.equal(s.stock(),0);
});
test('retry gets its own order when the product was hidden right after',async()=>{
 const s=shop();await assertSameOrder(s,order(),LOAD_LINES,()=>s.sql.exec('UPDATE products SET shop_visible=0'));
});
test('retry gets its own order instead of a rate limit',async()=>{
 const s=shop({stock:9});
 for(let i=0;i<5;i++)assert.equal((await s.post(order())).status,201);
 s.sql.exec('DELETE FROM shop_order_items;DELETE FROM shop_orders');
 await assertSameOrder(s,order(),THROTTLE);
});
for(const [name,change] of [['payment option was turned off','UPDATE shop_settings SET cod_enabled=0'],['shop was closed','UPDATE shop_settings SET enabled=0']])
 test('retry gets its own order on a later attempt when the '+name,async()=>{
  const s=shop({stock:5}),body=order();
  // The first attempt loses to a price change; the twin commits before the second attempt reads the shop.
  s.before(/^BATCH$/,async()=>s.sql.exec('UPDATE variants SET price_minor=2600'));
  await assertSameOrder(s,body,READ_SHOP,()=>s.sql.exec(change));
 });
test('without a twin the real rejection is reported',async()=>{
 const s=shop(),reply=await s.post(order(2));
 assert.equal(reply.status,409);assert.deepEqual([reply.error.code,reply.error.details],['STOCK_CONFLICT',[variantId]]);
 assert.equal(s.orders(),0);assert.equal(s.stock(),1);
});
test('another shopper taking the last unit is still a stock conflict',async()=>{
 const s=shop();s.before(LOAD_LINES,async()=>assert.equal((await s.post(order(),'other')).status,201));
 const reply=await s.post(order());
 assert.equal(reply.status,409);assert.equal(reply.error.code,'STOCK_CONFLICT');assert.equal(s.orders(),1);
});
test('a key reused for a different cart in that window is a key conflict',async()=>{
 const s=shop({stock:2}),body=order(2);
 s.before(LOAD_LINES,async()=>assert.equal((await s.post({...body,items:[{variantId,quantity:1}]},'twin')).status,201));
 const reply=await s.post(body);
 assert.equal(reply.status,409);assert.equal(reply.error.code,'DUPLICATE_IDEMPOTENCY_CONFLICT');
});

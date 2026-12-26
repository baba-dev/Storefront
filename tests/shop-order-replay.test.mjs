// Drives the real Hono app in process against the real migrations, so another request can be placed at an exact
// point inside a running one. The Worker specs cannot hold that window open.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)),migrations=root+'apps/api/migrations/';
// esbuild ships with wrangler; it is not a direct dependency of this repository.
const {build}=createRequire(createRequire(root+'apps/api/package.json').resolve('wrangler'))('esbuild');
const bundle=await build({entryPoints:[root+'apps/api/src/index.ts'],bundle:true,write:false,format:'esm',platform:'neutral',
 mainFields:['module','main'],conditions:['workerd','worker','import'],external:['cloudflare:*','node:*'],
 // Raw sockets exist only in workerd and are never opened here.
 plugins:[{name:'sockets',setup(b){b.onResolve({filter:/^cloudflare:sockets$/},a=>({path:a.path,namespace:'stub'}));
  b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const connect=()=>{throw new Error("no sockets")}'}));}}]});
const app=(await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))).default;
const LOAD_LINES=/LEFT JOIN stock_balances/,READ_SHOP=/FROM shop_settings WHERE enabled=1/,THROTTLE=/INTO auth_attempts/;
const variantId=crypto.randomUUID();
function shop({stock=1}={}){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(migrations+file,'utf8'));
 sql.exec(`INSERT INTO organizations(id,name,currency,created_at) VALUES('org','Toys','INR',1);
  INSERT INTO stores(id,organization_id,name,created_at) VALUES('store','org','Main',1);
  INSERT INTO products(id,organization_id,name,status,created_at) VALUES('p','org','Train','active',1);
  INSERT INTO variants(id,organization_id,product_id,name,price_minor,currency,track_stock) VALUES('${variantId}','org','p','Train',2500,'INR',1);
  INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES('m','org','store','${variantId}',${stock},'receipt',1);
  INSERT INTO shop_settings(organization_id,enabled,store_id,updated_at) VALUES('org',1,'store',1);`);
 // Hooks run once each, in order, just before the next statement that matches.
 const hooks=[];
 const reach=async text=>{if(hooks[0]?.at.test(text))await hooks.shift().run();};
 const statement=(text,args=[])=>({text,args,bind:(...a)=>statement(text,a),
  async first(){await reach(text);return sql.prepare(text).get(...args)??null;},
  async all(){await reach(text);return {results:sql.prepare(text).all(...args)};},
  async run(){await reach(text);sql.prepare(text).run(...args);return {};}});
 const DB={prepare:text=>statement(text),async batch(list){
  await reach('BATCH');sql.exec('BEGIN');
  try{for(const s of list)sql.prepare(s.text).run(...s.args);sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 const env={DB,APP_ENV:'development',SESSION_PEPPER:'unit-test-pepper-0123456789abcdef0123'};
 const post=async(body,ip='shopper')=>{
  const r=await app.fetch(new Request('http://shop.test/api/v1/shop/orders',{method:'POST',body:JSON.stringify(body),
   headers:{'content-type':'application/json','cf-connecting-ip':ip}}),env,{waitUntil(){},passThroughOnException(){}});
  return {status:r.status,...await r.json()};
 };
 return {sql,post,before:(at,run)=>hooks.push({at,run}),pending:()=>hooks.length,
  stock:()=>sql.prepare('SELECT quantity FROM stock_balances').get().quantity,orders:()=>sql.prepare('SELECT COUNT(*) AS n FROM shop_orders').get().n};
}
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

// Payment confirmation of a shop order against rivals that commit at the worst moment: after its reads, before its batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
const UNTRACKED=crypto.randomUUID();
const TABLES=['orders','order_items','order_payments','store_counters','sync_outbox'];
const count=(s,table)=>s.sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const shopOrder=s=>({...s.sql.prepare('SELECT id,status,payment_state,order_id FROM shop_orders').get()});
const audits=(s,action)=>s.sql.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action=?').get(action).n;
const place=async(s,items=[{variantId,quantity:2}])=>{
 const known=new Set(s.sql.prepare('SELECT id FROM shop_orders').all().map(r=>r.id));
 const r=await s.post({idempotencyKey:crypto.randomUUID(),items,fulfilment:'pickup',paymentPreference:'cod',customer:{name:'Asha',phone:'9876543210'}});
 assert.equal(r.status,201,JSON.stringify(r));
 return s.sql.prepare('SELECT id FROM shop_orders').all().find(r=>!known.has(r.id)).id;
};
const confirm=(s,id,key=crypto.randomUUID(),over={})=>s.merchant(`/shop-orders/${id}/confirm-payment`,{idempotencyKey:key,method:'cash',...over},{'idempotency-key':key});
const cancel=(s,id)=>s.merchant(`/shop-orders/${id}/cancel`,{reason:'Customer asked'});
const assertOneSale=(s,orderId)=>{
 for(const table of TABLES)assert.equal(count(s,table),1,table);
 assert.equal(audits(s,'shop.payment_confirmed'),1);
 assert.equal(s.sql.prepare('SELECT next_seq AS n FROM store_counters').get().n,1);
 const row=shopOrder(s);
 assert.deepEqual([row.status,row.payment_state,row.order_id],['confirmed','confirmed',orderId]);
};
test('a cancel that commits first leaves no trace of the sale',async()=>{
 const s=shop({stock:5}),id=await place(s);
 s.before(/^BATCH$/,async()=>assert.equal((await cancel(s,id)).status,200));
 const r=await confirm(s,id);
 assert.equal(s.pending(),0);assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.error.code,'ORDER_CANCELLED');
 for(const table of TABLES)assert.equal(count(s,table),0,table);
 assert.equal(audits(s,'shop.payment_confirmed'),0);
 assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE key LIKE 'shop-confirm:%'").get().n,0);
 const row=shopOrder(s);assert.deepEqual([row.status,row.payment_state,row.order_id],['cancelled','awaiting',null]);
 assert.equal(s.stock(),5);
});
test('a confirmation that commits first stops the cancel and its stock release',async()=>{
 const s=shop({stock:5}),id=await place(s);let paid;
 s.before(/^BATCH$/,async()=>{paid=await confirm(s,id);});
 const r=await cancel(s,id);
 assert.equal(paid.status,201,JSON.stringify(paid));
 assert.equal(r.status,409);assert.equal(r.error.code,'ALREADY_PAID');
 assert.equal(s.stock(),3);assert.equal(audits(s,'shop.order_cancelled'),0);assertOneSale(s,paid.data.orderId);
});
test('the same confirmation sent twice at once is one sale',async()=>{
 const s=shop({stock:5}),id=await place(s),key=crypto.randomUUID();let twin;
 s.before(/^BATCH$/,async()=>{twin=await confirm(s,id,key);});
 const r=await confirm(s,id,key);
 assert.equal(twin.status,201);assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.data.orderId,twin.data.orderId);
 assertOneSale(s,r.data.orderId);
});
test('two different confirmations at once are one sale and the loser is told',async()=>{
 const s=shop({stock:5}),id=await place(s);let rival;
 s.before(/^BATCH$/,async()=>{rival=await confirm(s,id);});
 const r=await confirm(s,id,undefined,{method:'manual_upi'});
 assert.equal(r.status,409,JSON.stringify(r));assert.deepEqual([r.error.code,r.error.details],['ALREADY_PAID',[rival.data.orderId]]);
 assertOneSale(s,rival.data.orderId);
 assert.equal(s.sql.prepare('SELECT method FROM order_payments').get().method,'cash');
});
test('one key cannot confirm two orders, even at once',async()=>{
 const s=shop({stock:5}),a=await place(s),b=await place(s),key=crypto.randomUUID();
 s.before(/^BATCH$/,async()=>assert.equal((await confirm(s,a,key)).status,201));
 const raced=await confirm(s,b,key),later=await confirm(s,b,key);
 for(const r of [raced,later]){assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.error.code,'DUPLICATE_IDEMPOTENCY_CONFLICT');}
 assert.equal(count(s,'orders'),1);
 assert.equal(s.sql.prepare('SELECT payment_state AS p FROM shop_orders WHERE id=?').get(b).p,'awaiting');
});
test('the sale keeps the price, tax and cost of the moment it was placed',async()=>{
 const s=shop({stock:3});
 s.sql.exec(`UPDATE variants SET cost_minor=700,tax_rate_bps=1800 WHERE id='${variantId}';
  UPDATE stock_balances SET total_cost_minor=1000,avg_cost_minor=333;
  INSERT INTO variants(id,organization_id,product_id,name,price_minor,cost_minor,tax_rate_bps,tax_mode,currency,track_stock,unit)
   VALUES('${UNTRACKED}','org','p','Wrap',1050,200,500,'inclusive','INR',0,'sheet');`);
 const id=await place(s,[{variantId,quantity:2},{variantId:UNTRACKED,quantity:3}]);
 const reserve={...s.sql.prepare("SELECT unit_cost_minor AS unit,-cost_delta_minor AS total FROM stock_movements WHERE reason='shop_reserve'").get()};
 assert.ok(reserve.total>0);
 s.sql.exec(`UPDATE variants SET cost_minor=9999,price_minor=8888,tax_rate_bps=0,tax_mode='exclusive',unit='box';
  INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,unit_cost_minor,cost_delta_minor,created_at)
   VALUES('m2','org','store','${variantId}',10,'receipt',5000,50000,1);`);
 const moves=count(s,'stock_movements'),r=await confirm(s,id);
 assert.equal(r.status,201,JSON.stringify(r));assert.equal(count(s,'stock_movements'),moves);
 const items=s.sql.prepare(`SELECT variant_id AS v,quantity AS q,unit_price_minor AS price,tax_mode AS mode,taxable_minor AS taxable,tax_minor AS tax,
  total_minor AS total,cost_minor_snapshot AS unit,cogs_total_minor AS cogs,unit_snapshot AS sold FROM order_items ORDER BY rowid`).all().map(x=>({...x}));
 assert.deepEqual(items,[
  {v:variantId,q:2,price:2500,mode:'exclusive',taxable:5000,tax:900,total:5900,unit:reserve.unit,cogs:reserve.total,sold:'pcs'},
  {v:UNTRACKED,q:3,price:1050,mode:'inclusive',taxable:3000,tax:150,total:3150,unit:200,cogs:600,sold:'sheet'}]);
 assert.deepEqual({...s.sql.prepare(`SELECT subtotal_minor AS subtotal,discount_minor AS discount,tax_minor AS tax,rounding_minor AS rounding,
  total_minor AS total,cost_total_minor AS cost,register_session_id AS session,cashier_id AS cashier,status FROM orders`).get()},
  {subtotal:8150,discount:0,tax:1050,rounding:0,total:9050,cost:reserve.total+600,session:null,cashier:'owner',status:'completed'});
});
test('cancel still works after the merchant stopped tracking stock for a reserved variant',async()=>{
 const s=shop({stock:2}),id=await place(s);
 assert.equal(s.stock(),0);
 s.sql.prepare('UPDATE variants SET track_stock=0 WHERE id=?').run(variantId);
 const r=await cancel(s,id);
 assert.equal(r.status,200,JSON.stringify(r));
 assert.equal(r.data.status,'cancelled');
 assert.equal(shopOrder(s).status,'cancelled');
 assert.equal(audits(s,'shop.order_cancelled'),1);
 // The reservation was not released for an untracked variant, and repeating the cancel changes nothing.
 assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE reason='shop_release'").get().n,0);
 assert.equal((await cancel(s,id)).status,200);
 assert.equal(audits(s,'shop.order_cancelled'),1);
});
test('cancel releases tracked lines and skips only the untracked ones in the same order',async()=>{
 const s=shop({stock:2});
 s.sql.exec(`INSERT INTO variants(id,organization_id,product_id,name,price_minor,currency,track_stock) VALUES('${UNTRACKED}','org','p','Spare',1000,'INR',1);
  INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES('m2','org','store','${UNTRACKED}',3,'receipt',1)`);
 const id=await place(s,[{variantId,quantity:2},{variantId:UNTRACKED,quantity:3}]);
 s.sql.prepare('UPDATE variants SET track_stock=0 WHERE id=?').run(UNTRACKED);
 assert.equal((await cancel(s,id)).status,200);
 const released=s.sql.prepare("SELECT variant_id AS v,delta FROM stock_movements WHERE reason='shop_release'").all();
 assert.deepEqual(released.map(r=>({...r})),[{v:variantId,delta:2}]);
});
test('confirming payment still works after the merchant stopped tracking stock for a reserved variant',async()=>{
 const s=shop({stock:2}),id=await place(s);
 s.sql.prepare('UPDATE variants SET track_stock=0 WHERE id=?').run(variantId);
 const r=await confirm(s,id);
 assert.equal(r.status,201,JSON.stringify(r));
 assert.equal(shopOrder(s).payment_state,'confirmed');
});

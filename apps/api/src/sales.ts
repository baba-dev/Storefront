import { Hono } from 'hono';
import { z } from 'zod';
import { calculateLine, quoteSale, allocateRefundLine, type SaleVariant } from '@storefront/domain';
import { checkoutRequestSchema } from '@storefront/contracts';
import type { AppEnv, ApiContext } from './types';
import { asData,apiId,now,fail,jsonBody,pageLimit,parseBody,principal,requirePermission,sqlError } from './types';
import { sha256 } from './security';

const sales=new Hono<AppEnv>();
// Evaluated within the D1 UPDATE, not from a potentially stale pre-close API read.
const expectedCashSql=`(SELECT rs.opening_cash_minor
 + COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay JOIN orders o ON o.id=pay.order_id
  WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id
   AND o.status IN ('completed','partially_returned','returned') AND pay.method='cash'),0)
 + COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm
  WHERE cm.organization_id=rs.organization_id AND cm.register_session_id=rs.id),0)
 - COALESCE((SELECT SUM(rf.amount_minor) FROM refunds rf JOIN orders o ON o.id=rf.order_id
  WHERE rf.organization_id=rs.organization_id AND rf.method='cash'
   AND (rf.cash_session_id=rs.id OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0)
 FROM register_sessions rs WHERE rs.id=register_sessions.id)`;

const id=z.string().uuid();
const minor=z.number().int().nonnegative().safe();
const activeSession=async(c:ApiContext,sessionId:string)=>{
 const p=principal(c);
 const row=await c.env.DB.prepare(`SELECT s.id,s.register_id AS registerId,r.store_id AS storeId,s.opening_cash_minor AS openingCashMinor
 FROM register_sessions s JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
 WHERE s.id=? AND s.organization_id=? AND s.closed_at IS NULL`).bind(sessionId,p.organizationId).first<{id:string;registerId:string;storeId:string;openingCashMinor:number}>();
 if(!row)fail('SESSION_CLOSED','Register session is not open.',409);
 return row!;
};
sales.post('/register-sessions/open',async c=>{
 const p=requirePermission(c,'register:open');
 const body=parseBody(await jsonBody(c),z.object({registerId:id,openingCashMinor:minor.default(0)}));
 const reg=await c.env.DB.prepare('SELECT store_id AS storeId FROM registers WHERE id=? AND organization_id=?').bind(body.registerId,p.organizationId).first();
 if(!reg)fail('NOT_FOUND','Register not found.',404);
 const idValue=apiId(),timestamp=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO register_sessions(id,organization_id,register_id,opened_by,opened_at,opening_cash_minor) VALUES(?,?,?,?,?,?)')
  .bind(idValue,p.organizationId,body.registerId,p.userId,timestamp,body.openingCashMinor),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'register.opened',idValue,timestamp)
 ]);}catch(err){sqlError(err);}
 return c.json(asData({id:idValue,registerId:body.registerId,openingCashMinor:body.openingCashMinor,openedAt:timestamp}),201);
});
sales.get('/register-sessions/active',async c=>{
 const p=requirePermission(c,'register:open'),registerId=c.req.query('registerId');
 if(!registerId)fail('VALIDATION_ERROR','registerId is required.',422);
 const row=await c.env.DB.prepare(`SELECT s.id,s.register_id AS registerId,s.opened_at AS openedAt,s.opening_cash_minor AS openingCashMinor
 FROM register_sessions s JOIN registers r ON r.id=s.register_id
 WHERE s.register_id=? AND s.organization_id=? AND r.organization_id=? AND s.closed_at IS NULL`)
 .bind(registerId,p.organizationId,p.organizationId).first();
 return c.json(asData(row));
});
sales.get('/register-sessions/:id/summary',async c=>{
 const p=requirePermission(c,'register:close'),sessionId=c.req.param('id');
 const session=await c.env.DB.prepare('SELECT id,opening_cash_minor AS openingCashMinor,closed_at AS closedAt,closing_cash_minor AS closingCashMinor,expected_cash_at_close_minor AS expectedCashAtCloseMinor,cash_variance_at_close_minor AS cashVarianceAtCloseMinor,closed_by AS closedBy FROM register_sessions WHERE id=? AND organization_id=?').bind(sessionId,p.organizationId).first();
 if(!session)fail('NOT_FOUND','Register session not found.',404);
 const byMethod=await c.env.DB.prepare(`SELECT pay.method,COUNT(*) AS transactions,COALESCE(SUM(pay.amount_minor),0) AS amountMinor
 FROM order_payments pay JOIN orders o ON o.id=pay.order_id
 WHERE o.organization_id=? AND o.register_session_id=? AND o.status IN ('completed','partially_returned','returned')
 GROUP BY pay.method`).bind(p.organizationId,sessionId).all();
 const cash=byMethod.results.find(x=>x.method==='cash');
 const movements=await c.env.DB.prepare(`SELECT COUNT(*) AS movementCount,
  COALESCE(SUM(amount_minor),0) AS amountMinor,
  COALESCE(SUM(CASE WHEN amount_minor>0 THEN amount_minor ELSE 0 END),0) AS cashInMinor,
  -COALESCE(SUM(CASE WHEN amount_minor<0 THEN amount_minor ELSE 0 END),0) AS cashOutMinor
  FROM cash_movements WHERE organization_id=? AND register_session_id=?`)
  .bind(p.organizationId,sessionId).first<{
   movementCount:number;amountMinor:number;cashInMinor:number;cashOutMinor:number
  }>();
 const refunds=await c.env.DB.prepare(`SELECT COALESCE(SUM(rf.amount_minor),0) AS amountMinor FROM refunds rf JOIN orders o ON o.id=rf.order_id WHERE rf.organization_id=? AND (rf.cash_session_id=? OR (rf.cash_session_id IS NULL AND o.register_session_id=?)) AND rf.method='cash'`).bind(p.organizationId,sessionId,sessionId).first<{amountMinor:number}>();
 const audit=await c.env.DB.prepare(`SELECT COUNT(*) AS closeAuditCount
  FROM audit_log WHERE organization_id=? AND action='register.closed' AND target_id=?`)
  .bind(p.organizationId,sessionId).first<{closeAuditCount:number}>();
 const expected=Number(session.openingCashMinor)+Number(cash?.amountMinor??0)+Number(movements?.amountMinor??0)-Number(refunds?.amountMinor??0);
 const snapped=session.closedAt!==null && session.expectedCashAtCloseMinor!==null;
 return c.json(asData({session,payments:byMethod.results,
  cashSalesMinor:Number(cash?.amountMinor??0),
  cashInMinor:Number(movements?.cashInMinor??0),
  cashOutMinor:Number(movements?.cashOutMinor??0),
  cashRefundMinor:Number(refunds?.amountMinor??0),
  cashMovementCount:Number(movements?.movementCount??0),
  closeAuditCount:Number(audit?.closeAuditCount??0),
  cashSnapshotDriftMinor:snapped?expected-Number(session.expectedCashAtCloseMinor):0,
  expectedCashMinor:snapped?Number(session.expectedCashAtCloseMinor):expected,
  cashDifferenceMinor:snapped?Number(session.cashVarianceAtCloseMinor):
   session.closingCashMinor===null?null:Number(session.closingCashMinor)-expected}));
});
// Server ledger for manager reconciliation. Cursor is a stable timestamp+UUID
// pair so movements created in the same second never disappear between pages.
sales.get('/register-sessions/:id/cash-movements',async c=>{
 const p=requirePermission(c,'register:close'),sessionId=c.req.param('id');
 if(!id.safeParse(sessionId).success)fail('VALIDATION_ERROR','Invalid shift ID.',422);
 const belongs=await c.env.DB.prepare(
  'SELECT 1 FROM register_sessions WHERE id=? AND organization_id=?'
 ).bind(sessionId,p.organizationId).first();
 if(!belongs)fail('NOT_FOUND','Register session not found.',404);
 const limit=pageLimit(c.req.query('limit'));
 const cursor=c.req.query('cursor')??'';
 let beforeAt=0,beforeId='';
 if(cursor){
  const [time,entryId,...extra]=cursor.split(':');
  beforeAt=Number(time);beforeId=entryId??'';
  if(extra.length||!Number.isSafeInteger(beforeAt)||beforeAt<0||!id.safeParse(beforeId).success)
   fail('VALIDATION_ERROR','Invalid cash ledger cursor.',422);
 }
 const range=cursor?' AND (cm.created_at<? OR (cm.created_at=? AND cm.id<?))':'';
 const params:unknown[]=[p.organizationId,sessionId];
 if(cursor)params.push(beforeAt,beforeAt,beforeId);
 params.push(limit+1);
 const rows=await c.env.DB.prepare(`
  SELECT cm.id,cm.amount_minor AS amountMinor,cm.reason,cm.actor_id AS actorId,
   cm.created_at AS createdAt,req.request_key AS idempotencyKey
  FROM cash_movements cm
   LEFT JOIN cash_movement_request_keys req ON req.movement_id=cm.id
    AND req.organization_id=cm.organization_id AND req.register_session_id=cm.register_session_id
  WHERE cm.organization_id=? AND cm.register_session_id=?${range}
  ORDER BY cm.created_at DESC,cm.id DESC LIMIT ?
 `).bind(...params).all<{
  id:string;amountMinor:number;reason:string;actorId:string;createdAt:number;
  idempotencyKey:string|null
 }>();
 const items=rows.results.slice(0,limit);
 const last=items.at(-1);
 return c.json({data:items,page:{
  cursor:rows.results.length>limit && last?`${last.createdAt}:${last.id}`:null
 }});
});
sales.post('/register-sessions/:id/cash-movements',async c=>{
 const p=requirePermission(c,'register:close'),sessionId=c.req.param('id');
 const body=parseBody(await jsonBody(c),z.object({
  idempotencyKey:id,amountMinor:z.number().int().safe().refine(x=>x!==0),
  reason:z.string().trim().min(3).max(180)
 }));
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Cash movement requires matching Idempotency-Key header and body.',422);
 const hash=await sha256(JSON.stringify({sessionId,amountMinor:body.amountMinor,reason:body.reason}));
 const loadPrior=()=>c.env.DB.prepare(`SELECT request_hash AS hash,response_json AS response
  FROM cash_movement_request_keys WHERE organization_id=? AND request_key=?`)
  .bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
 const replay=(prior:{hash:string;response:string})=>{
  if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT',
   'This cash movement reference was already used for a different request.',409);
  return c.json(JSON.parse(prior.response));
 };
 const prior=await loadPrior();
 if(prior)return replay(prior);
 const session=await activeSession(c,sessionId);
 const rowId=apiId(),timestamp=now();
 const receipt=asData({id:rowId,amountMinor:body.amountMinor,reason:body.reason,createdAt:timestamp});
 try{
  await c.env.DB.batch([
   c.env.DB.prepare('INSERT INTO cash_movements(id,organization_id,register_session_id,actor_id,amount_minor,reason,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(rowId,p.organizationId,session.id,p.userId,body.amountMinor,body.reason,timestamp),
   c.env.DB.prepare(`INSERT INTO cash_movement_request_keys
    (organization_id,request_key,register_session_id,request_hash,movement_id,response_json,created_at)
    VALUES(?,?,?,?,?,?,?)`)
    .bind(p.organizationId,body.idempotencyKey,session.id,hash,rowId,JSON.stringify(receipt),timestamp),
   c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(apiId(),p.organizationId,p.userId,'cash.movement',rowId,
     JSON.stringify({sessionId,amountMinor:body.amountMinor,reason:body.reason,
      idempotencyKey:body.idempotencyKey}),timestamp)
  ]);
 }catch(err){
  // A racing request may have committed the exact same key before this batch.
  const committed=await loadPrior();
  if(committed)return replay(committed);
  sqlError(err);
 }
 return c.json(receipt,201);
});
sales.post('/register-sessions/:id/close',async c=>{
 const p=requirePermission(c,'register:close'),sessionId=c.req.param('id');
 const body=parseBody(await jsonBody(c),z.object({
  closingCashMinor:minor,notes:z.string().trim().max(400).optional(),
  // Optional for legacy clients; upgraded clients always supply a stable key.
  idempotencyKey:id.optional()
 }));
 const requestKey=body.idempotencyKey??null;
 const header=c.req.header('Idempotency-Key')??null;
 if(header!==requestKey)fail('IDEMPOTENCY_REQUIRED',
  'Close reference must match the Idempotency-Key header and request body.',422);
 const hash=requestKey?await sha256(JSON.stringify({
  sessionId,closingCashMinor:body.closingCashMinor,notes:body.notes??null
 })):null;
 type CloseRow={id:string;closedAt:number|null;closingCashMinor:number|null;
  closeRequestKey:string|null;closeRequestHash:string|null};
 const load=()=>c.env.DB.prepare(`SELECT id,closed_at AS closedAt,closing_cash_minor AS closingCashMinor,
  close_request_key AS closeRequestKey,close_request_hash AS closeRequestHash
  FROM register_sessions WHERE id=? AND organization_id=?`)
  .bind(sessionId,p.organizationId).first<CloseRow>();
 const accepted=(row:CloseRow|null)=>{
  if(!row)fail('NOT_FOUND','Register session not found.',404);
  if(row.closedAt===null)return null;
  if(requestKey&&row.closeRequestKey===requestKey){
   if(row.closeRequestHash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT',
    'This close reference has different counted cash or notes.',409);
   return c.json(asData({id:sessionId,closedAt:row.closedAt,
    closingCashMinor:row.closingCashMinor}));
  }
  fail('SESSION_CLOSED','This register session was already closed.',409);
 };
 const earlier=await load();
 const completed=accepted(earlier);
 if(completed)return completed;
 const timestamp=now();
 try{
  const changed=await c.env.DB.prepare(`UPDATE register_sessions
    SET closed_at=?,closing_cash_minor=?,expected_cash_at_close_minor=${expectedCashSql},
    cash_variance_at_close_minor=?-${expectedCashSql},
    closed_by=?,close_request_key=?,close_request_hash=?,close_notes=?
    WHERE id=? AND organization_id=? AND closed_at IS NULL`)
   .bind(timestamp,body.closingCashMinor,body.closingCashMinor,p.userId,
    requestKey,hash,body.notes??null,sessionId,p.organizationId).run();
  // D1 metadata may count the AFTER UPDATE audit-trigger INSERT as a
  // separate change. A successful close is one updated session plus one audit.
  // Only a zero-change UPDATE lost the close race.
  if((changed.meta.changes??0)<1){
   const race=accepted(await load());
   if(race)return race;
   fail('SESSION_CLOSED','Register closed concurrently.',409);
  }
 }catch(err){
  const race=accepted(await load());
  if(race)return race;
  sqlError(err);
 }
 return c.json(asData({id:sessionId,closedAt:timestamp,closingCashMinor:body.closingCashMinor}));
});
sales.post('/checkout',async c=>{
 const p=requirePermission(c,'sales:create');
 const body=parseBody(await jsonBody(c),checkoutRequestSchema);
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Idempotency-Key header must match request body.',422);
 if(body.tender.method!=='cash'&&body.tender.attestedByCashier!==true)
  fail('ATTESTATION_REQUIRED','Card and UPI require explicit cashier attestation; no gateway payment is verified.',422);
 if(body.lines.some(line=>(line.discountMinor??0)>0)&&p.role==='cashier')fail('FORBIDDEN','Cashiers require manager approval for discounts.',403);
 const hash=await sha256(JSON.stringify(body));
 const prior=await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
 .bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
 if(prior){
  if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','The idempotency key was used for another request.',409);
  return c.json(JSON.parse(prior.response));
 }
 const session=await activeSession(c,body.registerSessionId);
 if(body.customerId){
  const customer=await c.env.DB.prepare('SELECT id FROM customers WHERE id=? AND organization_id=?')
   .bind(body.customerId,p.organizationId).first();
  if(!customer)fail('CUSTOMER_NOT_FOUND','Customer is not part of this business.',404);
 }
 const variantIds=body.lines.map(line=>line.variantId),placeholders=variantIds.map(()=>'?').join(',');
 const fetched=await c.env.DB.prepare(`SELECT v.id,v.name,v.sku,v.price_minor AS priceMinor,v.tax_rate_bps AS taxRateBps,
 v.currency,v.tax_mode AS taxMode,v.track_stock AS trackStock,COALESCE(sb.quantity,0) AS available
 FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id AND p.status='active'
 LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.variant_id=v.id AND sb.store_id=?
 WHERE v.organization_id=? AND v.id IN (${placeholders})`).bind(session.storeId,p.organizationId,...variantIds).all();
 const variants=new Map<string,SaleVariant>();
 for(const value of fetched.results as Record<string,unknown>[])variants.set(String(value.id),{
  id:String(value.id),name:String(value.name),sku:value.sku===null?null:String(value.sku),
  priceMinor:Number(value.priceMinor),taxRateBps:Number(value.taxRateBps),
  currency:String(value.currency),taxMode:value.taxMode==='inclusive'?'inclusive':'exclusive',trackStock:Boolean(value.trackStock),available:Number(value.available)
 });
 let quote:ReturnType<typeof quoteSale>;
 try{quote=quoteSale(body.lines,variants,body.tender);}catch(e){
  const message=e instanceof Error?e.message:'Invalid checkout';
  if(message.includes('INSUFFICIENT_STOCK'))fail('STOCK_CONFLICT','Insufficient inventory for this sale.',409);
  fail('INVALID_CHECKOUT',message,422);
 }
 const orderId=apiId(),timestamp=now(),change=quote!.changeMinor,amount=quote!.totals.totalMinor;
 const response=asData({id:orderId,status:'completed',currency:quote!.currency,...quote!.totals,changeMinor:change,storeId:session.storeId,
  paymentMethod:body.tender.method,paymentVerification:'cashier_attested',createdAt:timestamp});
 const statements:D1PreparedStatement[]=[
  // Commits atomically with orders/idempotency. Manager review inserts the
  // same unique fence, preventing a stale offline replay after cash was settled.
  c.env.DB.prepare('INSERT INTO checkout_key_fences(organization_id,request_key,kind,created_at) VALUES(?,?,?,?)')
   .bind(p.organizationId,body.idempotencyKey,'checkout',timestamp),
  c.env.DB.prepare(`INSERT INTO orders(id,organization_id,store_id,register_session_id,cashier_id,customer_id,status,currency,subtotal_minor,discount_minor,tax_minor,total_minor,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(orderId,p.organizationId,session.storeId,session.id,p.userId,body.customerId??null,'completed',quote!.currency,quote!.totals.subtotalMinor,quote!.totals.discountMinor,quote!.totals.taxMinor,amount,timestamp)
 ];
 for(const line of quote!.lines){
  statements.push(c.env.DB.prepare(`INSERT INTO order_items(id,order_id,variant_id,name_snapshot,sku_snapshot,quantity,unit_price_minor,discount_minor,tax_minor,total_minor,tax_mode,taxable_minor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
  .bind(apiId(),orderId,line.variantId,line.nameSnapshot,line.skuSnapshot,line.quantity,line.unitPriceMinor,line.discountMinor,line.taxMinor,line.totalMinor,line.taxMode,line.taxableMinor));
  if(variants.get(line.variantId)?.trackStock){
   statements.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,session.storeId,line.variantId,-line.quantity,'sale',orderId,timestamp));
  }
 }
 statements.push(c.env.DB.prepare('INSERT INTO order_payments(id,order_id,method,amount_minor,status,reference,verification,attested_by_user_id) VALUES(?,?,?,?,?,?,?,?)')
  .bind(apiId(),orderId,body.tender.method,amount,'confirmed_manual',null,'cashier_attested',p.userId));
 statements.push(c.env.DB.prepare('INSERT INTO idempotency_keys(organization_id,key,request_hash,response,created_at) VALUES(?,?,?,?,?)')
  .bind(p.organizationId,body.idempotencyKey,hash,JSON.stringify(response),timestamp));
 statements.push(c.env.DB.prepare('INSERT INTO sync_outbox(id,organization_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)')
  .bind(apiId(),p.organizationId,'sale.completed',JSON.stringify({orderId,storeId:session.storeId}),timestamp));
 try{await c.env.DB.batch(statements);}catch(err){
  const competing=await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
  .bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
  if(competing){if(competing.hash===hash)return c.json(JSON.parse(competing.response));fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Idempotency key already used.',409);}
  const fence=await c.env.DB.prepare('SELECT kind FROM checkout_key_fences WHERE organization_id=? AND request_key=?')
   .bind(p.organizationId,body.idempotencyKey).first<{kind:string}>();
  if(fence?.kind==='review')fail('OFFLINE_PAYMENT_ALREADY_REVIEWED',
   'A manager already reconciled this offline payment. Do not replay it or take payment again.',409);
  const msg=String(err);
  if(msg.includes('SESSION_CLOSED'))fail('SESSION_CLOSED','Register was closed before checkout completed.',409);
  sqlError(err);
 }
 return c.json(response,201);
});
sales.get('/orders',async c=>{
 const p=principal(c);
 if(p.role==='cashier')requirePermission(c,'sales:create');else requirePermission(c,'sales:read');
 const limit=pageLimit(c.req.query('limit')),cursor=c.req.query('cursor')??'';
 const storeId=c.req.query('storeId')??'';
 if(storeId){
  const belongs=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(storeId,p.organizationId).first();
  if(!belongs)fail('NOT_FOUND','Store not found.',404);
 }
 const rows=await c.env.DB.prepare(`SELECT id,store_id AS storeId,register_session_id AS registerSessionId,customer_id AS customerId,status,currency,
 subtotal_minor AS subtotalMinor,discount_minor AS discountMinor,tax_minor AS taxMinor,total_minor AS totalMinor,created_at AS createdAt
 FROM orders WHERE organization_id=? AND id>? AND (?='' OR store_id=?) AND (?=0 OR cashier_id=?) ORDER BY id LIMIT ?`)
 .bind(p.organizationId,cursor,storeId,storeId,p.role==='cashier'?1:0,p.userId,limit+1).all();
 const items=rows.results as Record<string,unknown>[];
 return c.json({data:items.slice(0,limit),page:{cursor:items.length>limit?String(items[limit-1]?.id):null}});
});
async function loadOrder(c:ApiContext,orderId:string){
 const p=principal(c);
 const order=await c.env.DB.prepare(`SELECT id,store_id AS storeId,register_session_id AS registerSessionId,cashier_id AS cashierId,customer_id AS customerId,
 status,currency,subtotal_minor AS subtotalMinor,discount_minor AS discountMinor,tax_minor AS taxMinor,
 total_minor AS totalMinor,created_at AS createdAt FROM orders WHERE id=? AND organization_id=?`).bind(orderId,p.organizationId).first<{id:string;storeId:string;registerSessionId:string|null;cashierId:string;customerId:string|null;status:string;currency:string;subtotalMinor:number;discountMinor:number;taxMinor:number;totalMinor:number;createdAt:number}>();
 if(!order)fail('NOT_FOUND','Order not found.',404);
 const items=await c.env.DB.prepare(`SELECT id,variant_id AS variantId,name_snapshot AS name,
 sku_snapshot AS sku,oi.quantity,unit_price_minor AS unitPriceMinor,discount_minor AS discountMinor,
 tax_minor AS taxMinor,total_minor AS totalMinor,oi.tax_mode AS taxMode,oi.taxable_minor AS taxableMinor,COALESCE(rq.quantity,0) AS returnedQuantity FROM order_items oi
 LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id WHERE oi.order_id=?`).bind(orderId).all();
 const payments=await c.env.DB.prepare('SELECT id,method,amount_minor AS amountMinor,status,verification,attested_by_user_id AS attestedByUserId FROM order_payments WHERE order_id=?').bind(orderId).all();
 return {...order,items:items.results,payments:payments.results};
}
sales.get('/orders/:id',async c=>{
 const p=principal(c);
 if(p.role==='cashier')requirePermission(c,'sales:create');else requirePermission(c,'sales:read');
 const order=await loadOrder(c,c.req.param('id'));
 if(p.role==='cashier'&&order.cashierId!==p.userId)fail('FORBIDDEN','Cashiers can view only their own sales.',403);
 return c.json(asData(order));
});
sales.get('/orders/:id/receipt',async c=>{
 const p=principal(c);
 if(p.role==='cashier')requirePermission(c,'sales:create');else requirePermission(c,'sales:read');
 const order=await loadOrder(c,c.req.param('id'));
 if(p.role==='cashier'&&order.cashierId!==p.userId)fail('FORBIDDEN','Cashiers can print only their own receipts.',403);const store=await c.env.DB.prepare('SELECT name FROM stores WHERE id=? AND organization_id=?').bind(order.storeId,p.organizationId).first();
 const organization=await c.env.DB.prepare('SELECT name,currency FROM organizations WHERE id=?').bind(p.organizationId).first();
 return c.json(asData({organization,store,order}));
});
sales.post('/orders/:id/returns',async c=>{
 const p=requirePermission(c,'sales:refund'),orderId=c.req.param('id');
 const schema=z.object({
  idempotencyKey:id, registerSessionId:id.optional(),
  reason:z.string().trim().min(3).max(250),
  method:z.enum(['cash','external_card','manual_upi']),attestedByCashier:z.boolean().optional(),
  items:z.array(z.object({orderItemId:id,quantity:z.number().int().positive(),restock:z.boolean().default(false)})).min(1).max(100)
 });
 const body=parseBody(await jsonBody(c),schema);
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Refund requires matching Idempotency-Key header and body.',422);
 if(body.method==='cash'&&!body.registerSessionId)
  fail('REFUND_REGISTER_REQUIRED','An open register session is required for a cash refund.',422);
 if(body.method!=='cash'&&body.attestedByCashier!==true)
  fail('ATTESTATION_REQUIRED','External card and UPI refunds require explicit cashier attestation.',422);
 if(new Set(body.items.map(i=>i.orderItemId)).size!==body.items.length)
  fail('DUPLICATE_RETURN_LINE','A return item cannot be repeated.',422);
 const hash=await sha256(JSON.stringify({orderId,...body}));
 const loadPrior=()=>c.env.DB.prepare(
  'SELECT request_hash AS hash,response_json AS response FROM refund_request_keys WHERE organization_id=? AND key=?'
 ).bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
 const previous=await loadPrior();
 if(previous){
  if(previous.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Refund reference was used for a different request.',409);
  return c.json(JSON.parse(previous.response));
 }
 const order=await loadOrder(c,orderId);
 if(!['completed','partially_returned'].includes(order.status))
  fail('ORDER_NOT_REFUNDABLE','Order is not eligible for another refund.',409);
 const refundId=apiId(),timestamp=now(),stmts:D1PreparedStatement[]=[];
 const itemMap=new Map((order.items as Record<string,unknown>[]).map(item=>[String(item.id),item]));
 const returned=new Map((order.items as Record<string,unknown>[]).map(item=>[String(item.id),Number(item.returnedQuantity??0)]));
 let totalMinor=0,taxRefundMinor=0;
 const allocations:{item:Record<string,unknown>;quantity:number;before:number;restock:boolean;amountMinor:number;taxMinor:number}[]=[];
 for(const requested of body.items){
  const line=itemMap.get(requested.orderItemId);
  if(!line)fail('NOT_FOUND','Order item not found.',404);
  const sold=Number(line.quantity),before=returned.get(requested.orderItemId)??0;
  if(before+requested.quantity>sold)fail('REFUND_QUANTITY_EXCEEDED','Refund exceeds the purchased quantity.',409);
  let allocation:{amountMinor:number;taxMinor:number};
  try{
   allocation=allocateRefundLine({quantity:sold,totalMinor:Number(line.totalMinor),taxMinor:Number(line.taxMinor)},before,requested.quantity);
  }catch{fail('INVALID_REFUND','Refund arithmetic exceeds supported precision.',422);}
  totalMinor+=allocation!.amountMinor;taxRefundMinor+=allocation!.taxMinor;
  if(!Number.isSafeInteger(totalMinor)||!Number.isSafeInteger(taxRefundMinor))
   fail('AMOUNT_OVERFLOW','Refund exceeds supported currency precision.',422);
  allocations.push({item:line,quantity:requested.quantity,before,restock:requested.restock,...allocation!});
 }
 const response=asData({id:refundId,orderId:order.id,amountMinor:totalMinor,
  taxMinor:taxRefundMinor,method:body.method,refundVerification:'cashier_attested',
  cashSessionId:body.method==='cash'?body.registerSessionId:null,createdAt:timestamp});
 stmts.push(c.env.DB.prepare(
  'INSERT INTO refunds(id,organization_id,order_id,actor_id,amount_minor,reason,method,cash_session_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)'
 ).bind(refundId,p.organizationId,order.id,p.userId,totalMinor,body.reason,body.method,
  body.method==='cash'?body.registerSessionId!:null,timestamp));
 for(const entry of allocations){
  stmts.push(c.env.DB.prepare(
   'INSERT INTO refund_items(id,refund_id,order_item_id,quantity,amount_minor,tax_minor,restock,returned_before) VALUES(?,?,?,?,?,?,?,?)'
  ).bind(apiId(),refundId,entry.item.id,entry.quantity,entry.amountMinor,entry.taxMinor,
   entry.restock?1:0,entry.before));
  if(entry.restock&&entry.item.variantId)stmts.push(c.env.DB.prepare(
   'INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)'
  ).bind(apiId(),p.organizationId,order.storeId,entry.item.variantId,entry.quantity,'return',refundId,timestamp));
 }
 stmts.push(c.env.DB.prepare(`UPDATE orders
  SET status=CASE WHEN EXISTS(
   SELECT 1 FROM order_items oi LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id
   WHERE oi.order_id=? AND COALESCE(rq.quantity,0)<oi.quantity
  ) THEN 'partially_returned' ELSE 'returned' END
  WHERE id=? AND organization_id=? AND status IN ('completed','partially_returned')`)
  .bind(order.id,order.id,p.organizationId));
 stmts.push(c.env.DB.prepare(
  'INSERT INTO refund_request_keys(organization_id,key,order_id,request_hash,refund_id,response_json,created_at) VALUES(?,?,?,?,?,?,?)'
 ).bind(p.organizationId,body.idempotencyKey,order.id,hash,refundId,JSON.stringify(response),timestamp));
 stmts.push(c.env.DB.prepare(
  'INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)'
 ).bind(apiId(),p.organizationId,p.userId,'sale.refunded',order.id,
  JSON.stringify({refundId,amountMinor:totalMinor,taxMinor:taxRefundMinor,verification:'cashier_attested'}),timestamp));
 try{await c.env.DB.batch(stmts);}catch(err){
  const competing=await loadPrior();
  if(competing){
   if(competing.hash===hash)return c.json(JSON.parse(competing.response));
   fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Refund reference was used for another request.',409);
  }
  sqlError(err);
 }
 return c.json(response,201);
});
sales.get('/reports/summary',async c=>{
 const p=requirePermission(c,'reports:read'),storeId=c.req.query('storeId')??'';
 const from=Number(c.req.query('from')??0),to=Number(c.req.query('to')??now()+1);
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to<from)fail('VALIDATION_ERROR','Invalid date range.',422);
 const row=await c.env.DB.prepare(`SELECT COUNT(*) AS orderCount,COALESCE(SUM(total_minor),0) AS grossSalesMinor,COALESCE(SUM(tax_minor),0) AS taxMinor
 FROM orders WHERE organization_id=? AND status IN ('completed','partially_returned','returned') AND created_at>=? AND created_at<?
 AND (?='' OR store_id=?)`).bind(p.organizationId,from,to,storeId,storeId).first();
 const refunds=await c.env.DB.prepare(`SELECT COALESCE(SUM(rf.amount_minor),0) AS refundedMinor
 FROM refunds rf JOIN orders o ON o.id=rf.order_id
 WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
 AND (?='' OR o.store_id=?)`).bind(p.organizationId,from,to,storeId,storeId).first<{refundedMinor:number}>();
 const refundedTaxes=await c.env.DB.prepare(`SELECT COALESCE(SUM(ri.tax_minor),0) AS value
 FROM refund_items ri JOIN refunds rf ON rf.id=ri.refund_id JOIN orders o ON o.id=rf.order_id
 WHERE rf.organization_id=? AND rf.created_at>=? AND rf.created_at<?
 AND (?='' OR o.store_id=?)`).bind(p.organizationId,from,to,storeId,storeId).first<{value:number}>();
 const refundedTaxMinor=Number(refundedTaxes?.value??0);
 return c.json(asData({...row,refundedMinor:refunds?.refundedMinor??0,refundedTaxMinor,
  netTaxMinor:Number(row?.taxMinor??0)-refundedTaxMinor,
  netSalesMinor:Number(row?.grossSalesMinor??0)-Number(refunds?.refundedMinor??0)}));
});
sales.get('/reports/products',async c=>{
 const p=requirePermission(c,'reports:read'),from=Number(c.req.query('from')??0),to=Number(c.req.query('to')??now()+1);
 const rows=await c.env.DB.prepare(`SELECT oi.variant_id AS variantId,oi.name_snapshot AS name,
 SUM(oi.quantity) AS unitsSold,SUM(oi.total_minor) AS grossSalesMinor
 FROM order_items oi JOIN orders o ON o.id=oi.order_id
 WHERE o.organization_id=? AND o.status IN ('completed','partially_returned','returned') AND o.created_at>=? AND o.created_at<?
 GROUP BY oi.variant_id,oi.name_snapshot ORDER BY grossSalesMinor DESC LIMIT 100`).bind(p.organizationId,from,to).all();
 return c.json(asData(rows.results));
});
export default sales;

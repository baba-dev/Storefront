import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from './types';
import { asData,apiId,now,fail,jsonBody,parseBody,principal,requirePermission,sqlError } from './types';
import { sha256 } from './security';
const purchasing=new Hono<AppEnv>();
const id=z.string().uuid();
const supplierInput=z.object({name:z.string().trim().min(2).max(180),email:z.string().email().max(254).nullish(),phone:z.string().max(40).nullish()});
purchasing.get('/suppliers',async c=>{
 const p=requirePermission(c,'purchasing:read');
 const rows=await c.env.DB.prepare('SELECT id,name,email,phone,created_at AS createdAt FROM suppliers WHERE organization_id=? ORDER BY name LIMIT 200')
 .bind(p.organizationId).all();
 return c.json(asData(rows.results));
});
purchasing.post('/suppliers',async c=>{
 const p=requirePermission(c,'inventory:write'),body=parseBody(await jsonBody(c),supplierInput),supplierId=apiId();
 await c.env.DB.prepare('INSERT INTO suppliers(id,organization_id,name,email,phone,created_at) VALUES(?,?,?,?,?,?)')
  .bind(supplierId,p.organizationId,body.name,body.email??null,body.phone??null,now()).run();
 return c.json(asData({id:supplierId,...body}),201);
});
purchasing.patch('/suppliers/:id',async c=>{
 const p=requirePermission(c,'inventory:write'),body=parseBody(await jsonBody(c),supplierInput.partial());
 const row=await c.env.DB.prepare('SELECT name,email,phone FROM suppliers WHERE id=? AND organization_id=?')
 .bind(c.req.param('id'),p.organizationId).first<{name:string;email:string|null;phone:string|null}>();
 if(!row)fail('NOT_FOUND','Supplier not found.',404);
 const next={name:body.name??row.name,email:body.email===undefined?row.email:body.email,phone:body.phone===undefined?row.phone:body.phone};
 await c.env.DB.prepare('UPDATE suppliers SET name=?,email=?,phone=? WHERE id=? AND organization_id=?')
  .bind(next.name,next.email,next.phone,c.req.param('id'),p.organizationId).run();
 return c.json(asData({id:c.req.param('id'),...next}));
});
purchasing.post('/purchase-orders',async c=>{
 const p=requirePermission(c,'inventory:write');
 const body=parseBody(await jsonBody(c),z.object({storeId:id,supplierId:id,items:z.array(z.object({
  variantId:id,quantity:z.number().int().positive().max(1000000),unitCostMinor:z.number().int().nonnegative().safe()
 })).min(1).max(100)}));
 if(new Set(body.items.map(x=>x.variantId)).size!==body.items.length)fail('DUPLICATE_VARIANT','Duplicate purchase-order item.',422);
 const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(body.storeId,p.organizationId).first();
 const supplier=await c.env.DB.prepare('SELECT 1 FROM suppliers WHERE id=? AND organization_id=?').bind(body.supplierId,p.organizationId).first();
 if(!store||!supplier)fail('NOT_FOUND','Store or supplier not found.',404);
 const ids=body.items.map(x=>x.variantId),marks=ids.map(()=>'?').join(',');
 const variants=await c.env.DB.prepare(`SELECT id FROM variants WHERE organization_id=? AND id IN (${marks})`).bind(p.organizationId,...ids).all();
 if(variants.results.length!==ids.length)fail('NOT_FOUND','One or more variants were not found in this business.',404);
 const purchaseOrderId=apiId(),ts=now();
 const stmts:D1PreparedStatement[]=[
  c.env.DB.prepare('INSERT INTO purchase_orders(id,organization_id,store_id,supplier_id,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(purchaseOrderId,p.organizationId,body.storeId,body.supplierId,'ordered',p.userId,ts,ts)
 ];
 const items=[];
 for(const line of body.items){
  const itemId=apiId();items.push({id:itemId,...line});
  stmts.push(c.env.DB.prepare('INSERT INTO purchase_order_items(id,purchase_order_id,variant_id,quantity,unit_cost_minor) VALUES(?,?,?,?,?)')
   .bind(itemId,purchaseOrderId,line.variantId,line.quantity,line.unitCostMinor));
 }
 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
 .bind(apiId(),p.organizationId,p.userId,'purchase.created',purchaseOrderId,ts));
 try{await c.env.DB.batch(stmts);}catch(err){sqlError(err);}
 return c.json(asData({id:purchaseOrderId,storeId:body.storeId,supplierId:body.supplierId,status:'ordered',items}),201);
});
purchasing.get('/purchase-orders',async c=>{
 const p=requirePermission(c,'purchasing:read');
 const rows=await c.env.DB.prepare(`SELECT po.id,po.store_id AS storeId,po.supplier_id AS supplierId,s.name AS supplierName,
 po.status,po.created_at AS createdAt,po.updated_at AS updatedAt
 FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id
 WHERE po.organization_id=? ORDER BY po.created_at DESC LIMIT 100`).bind(p.organizationId).all();
 return c.json(asData(rows.results));
});
purchasing.get('/purchase-orders/:id',async c=>{
 const p=requirePermission(c,'purchasing:read');
 const po=await c.env.DB.prepare(`SELECT id,store_id AS storeId,supplier_id AS supplierId,status,created_at AS createdAt
 FROM purchase_orders WHERE id=? AND organization_id=?`).bind(c.req.param('id'),p.organizationId).first();
 if(!po)fail('NOT_FOUND','Purchase order not found.',404);
 const lines=await c.env.DB.prepare(`SELECT poi.id,poi.variant_id AS variantId,v.name,poi.quantity,
 poi.received_quantity AS receivedQuantity,poi.unit_cost_minor AS unitCostMinor
 FROM purchase_order_items poi JOIN variants v ON v.id=poi.variant_id
 WHERE poi.purchase_order_id=? AND v.organization_id=?`).bind(c.req.param('id'),p.organizationId).all();
 return c.json(asData({...po,items:lines.results}));
});
purchasing.post('/purchase-orders/:id/receive',async c=>{
 const p=requirePermission(c,'inventory:write'),purchaseOrderId=c.req.param('id');
 const body=parseBody(await jsonBody(c),z.object({idempotencyKey:id,
 items:z.array(z.object({itemId:id,quantity:z.number().int().positive().max(1000000)})).min(1).max(100)}));
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Idempotency header must match request.',422);
 if(new Set(body.items.map(x=>x.itemId)).size!==body.items.length)fail('DUPLICATE_LINE','Duplicate receipt item.',422);
 const hash=await sha256(JSON.stringify({purchaseOrderId,...body}));
 const previous=await c.env.DB.prepare('SELECT id,request_hash AS hash FROM purchase_receipts WHERE organization_id=? AND idempotency_key=?')
  .bind(p.organizationId,body.idempotencyKey).first<{id:string;hash:string}>();
 if(previous){
  if(previous.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Idempotency key used for another receipt.',409);
  return c.json(asData({id:previous.id,purchaseOrderId,replayed:true}));
 }
 const po=await c.env.DB.prepare('SELECT id,store_id AS storeId,status FROM purchase_orders WHERE id=? AND organization_id=?')
  .bind(purchaseOrderId,p.organizationId).first<{id:string;storeId:string;status:string}>();
 if(!po)fail('NOT_FOUND','Purchase order not found.',404);
 if(!['ordered','partial'].includes(po.status))fail('INVALID_PURCHASE_STATE','Purchase order cannot receive items.',409);
 const marks=body.items.map(()=>'?').join(',');
 const rows=await c.env.DB.prepare(`SELECT id,variant_id AS variantId,quantity,received_quantity AS receivedQuantity
 FROM purchase_order_items WHERE purchase_order_id=? AND id IN (${marks})`)
  .bind(purchaseOrderId,...body.items.map(x=>x.itemId)).all();
 const valid=new Map(rows.results.map(x=>[String(x.id),x]));
 if(valid.size!==body.items.length)fail('NOT_FOUND','Purchase-order line not found.',404);
 const receiptId=apiId(),ts=now();
 const stmts:D1PreparedStatement[]=[
  c.env.DB.prepare('INSERT INTO purchase_receipts(id,organization_id,purchase_order_id,actor_id,idempotency_key,request_hash,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(receiptId,p.organizationId,po.id,p.userId,body.idempotencyKey,hash,ts)
 ];
 for(const item of body.items){
  const line=valid.get(item.itemId)!;
  if(Number(line.receivedQuantity)+item.quantity>Number(line.quantity))fail('PURCHASE_OVER_RECEIPT','Receipt exceeds remaining ordered quantity.',409);
  const receiptItemId=apiId();
  stmts.push(c.env.DB.prepare('INSERT INTO purchase_receipt_items(id,receipt_id,purchase_order_item_id,quantity) VALUES(?,?,?,?)')
   .bind(receiptItemId,receiptId,item.itemId,item.quantity));
  stmts.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,po.storeId,line.variantId,item.quantity,'purchase_receipt',receiptItemId,ts));
 }
 stmts.push(c.env.DB.prepare(`UPDATE purchase_orders SET status=CASE
 WHEN NOT EXISTS(SELECT 1 FROM purchase_order_items WHERE purchase_order_id=? AND received_quantity<quantity) THEN 'received'
 ELSE 'partial' END,updated_at=? WHERE id=? AND organization_id=?`)
 .bind(po.id,ts,po.id,p.organizationId));
 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'purchase.received',po.id,JSON.stringify({receiptId,items:body.items}),ts));
 try{await c.env.DB.batch(stmts);}catch(err){
  const again=await c.env.DB.prepare('SELECT id,request_hash AS hash FROM purchase_receipts WHERE organization_id=? AND idempotency_key=?')
   .bind(p.organizationId,body.idempotencyKey).first<{id:string;hash:string}>();
  if(again){if(again.hash===hash)return c.json(asData({id:again.id,purchaseOrderId,replayed:true}));fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Receipt request key conflict.',409);}
  if(String(err).includes('PURCHASE_OVER_RECEIPT'))fail('PURCHASE_OVER_RECEIPT','Receiving exceeds ordered quantity.',409);
  sqlError(err);
 }
 return c.json(asData({id:receiptId,purchaseOrderId,receivedAt:ts,lines:body.items}),201);
});
export default purchasing;

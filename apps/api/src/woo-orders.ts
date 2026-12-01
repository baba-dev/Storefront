import type { Bindings } from './types';
import { allocateCogsOutflow, currencyMinorDigits } from '@storefront/domain';
import { sha256 } from './security';
import { decimalMinor,desiredAppliedQuantity,integerId,type RemoteOrder,type RemoteOrderLine } from './woo-model';
import { conflict,remote,type WooConnection,WooFault } from './woo-connection';

type OrderLineRow={
 id:string;remoteLineId:string;variantId:string|null;storeId:string|null;
 appliedQuantity:number;grossAppliedQuantity:number;restockApprovedQuantity:number;orderedQuantity:number;
};
type ApprovedMapping={
 id:string;localVariantId:string;storeId:string|null;state:string;stockMode:string;
};
async function onlineStatus(env:Bindings,conn:WooConnection,order:RemoteOrder,stockState:string,total:number):Promise<void>{
 const now=Math.floor(Date.now()/1000);
 await env.DB.prepare(`INSERT INTO online_orders
 (id,organization_id,connection_id,external_order_id,fulfillment_store_id,status,currency,total_minor,stock_state,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(connection_id,external_order_id) DO UPDATE SET
 status=excluded.status,stock_state=excluded.stock_state,updated_at=excluded.updated_at`)
 .bind(crypto.randomUUID(),conn.organizationId,conn.id,String(order.id),conn.storeId,order.status,
  order.currency,total,stockState,now,now).run();
}
export async function reconcileOrder(env:Bindings,conn:WooConnection,id:number):Promise<void>{
 const response=await remote(env,conn,{kind:'orders',id});
 let order:RemoteOrder;
 try{order=await response.json() as RemoteOrder;}catch{throw new WooFault('WOO_ORDER_INVALID',false);}
 if(!integerId(order.id)||!Array.isArray(order.line_items)||typeof order.status!=='string'||
  typeof order.currency!=='string'||typeof order.total!=='string')
  throw new WooFault('WOO_ORDER_INVALID',false);
 const localCurrency=(await env.DB.prepare('SELECT currency FROM organizations WHERE id=?')
  .bind(conn.organizationId).first<{currency:string}>())?.currency??'INR';
 if(order.currency!==localCurrency){
  await conflict(env,conn,'ORDER_CURRENCY_MISMATCH',{orderId:order.id,currency:order.currency},undefined,String(order.id));
  throw new WooFault('ORDER_CURRENCY_MISMATCH',false);
 }
 const total=decimalMinor(order.total,currencyMinorDigits(localCurrency));
 if(total===null)throw new WooFault('ORDER_AMOUNT_INVALID',false);
 const paid=['processing','completed'].includes(order.status),orderId=String(order.id);
 const refundsByLine=new Map<string,number>();
 if((order.refunds??[]).length){
  // Woo refund item IDs are not always original order-line IDs. Only explicit
  // order_item_id or _refunded_item_id metadata can attribute a refund safely.
  for(let page=1;page<=8;page++){
   const response=await remote(env,conn,{kind:'refunds',id:order.id,page});
   let refunds:Array<{line_items?:Array<{quantity?:number;order_item_id?:number;
    meta_data?:Array<{key:string;value:unknown}>}>}>;
   try{refunds=await response.json() as typeof refunds;}catch{throw new WooFault('WOO_REFUND_INVALID',false);}
   if(!Array.isArray(refunds))throw new WooFault('WOO_REFUND_INVALID',false);
   for(const refund of refunds)for(const line of refund.line_items??[]){
    const reference=line.order_item_id??Number(line.meta_data?.find(x=>x.key==='_refunded_item_id')?.value);
    if(!integerId(reference)){
     await conflict(env,conn,'REFUND_LINE_UNATTRIBUTED',{orderId},undefined,orderId);
     continue;
    }
    const quantity=Math.abs(Number(line.quantity??0));
    if(!Number.isSafeInteger(quantity)||quantity<1)continue;
    refundsByLine.set(String(reference),(refundsByLine.get(String(reference))??0)+quantity);
   }
   if(refunds.length<25)break;
   if(page===8)throw new WooFault('WOO_REFUND_PAGINATION_LIMIT',false);
  }
 }
 
 const previous=await env.DB.prepare(`SELECT id,stock_state AS stockState,status
 FROM online_orders WHERE connection_id=? AND external_order_id=?`)
  .bind(conn.id,orderId).first<{id:string;stockState:string;status:string}>();
 const priorLines=await env.DB.prepare(`SELECT id,remote_line_id AS remoteLineId,variant_id AS variantId,
 store_id AS storeId,applied_quantity AS appliedQuantity,gross_applied_quantity AS grossAppliedQuantity,
 ordered_quantity AS orderedQuantity,
 restock_approved_quantity AS restockApprovedQuantity
 FROM woo_order_lines WHERE connection_id=? AND remote_order_id=?`)
  .bind(conn.id,orderId).all<OrderLineRow>();
 if(previous?.stockState==='applied'&&priorLines.results.length===0){
  await conflict(env,conn,'LEGACY_ORDER_BACKFILL_REQUIRED',{orderId},undefined,orderId);
  throw new WooFault('LEGACY_ORDER_BACKFILL_REQUIRED',false);
 }
 const existing=new Map(priorLines.results.map(row=>[row.remoteLineId,row]));
 // A merchant's local stock baseline may already include every older Woo sale.
 // Never double-debit orders created before first activation. Require explicit
 // stock reconciliation instead of treating historical purchases as new sales.
 if(conn.cutoverAt!==null && previous?.stockState!=='applied'){
  const date=order.date_created_gmt;
  const created=typeof date==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/.test(date)
   ?Date.parse(date.endsWith('Z')?date:date+'Z'):NaN;
  if(!Number.isFinite(created)||Math.floor(created/1000)<conn.cutoverAt){
   await conflict(env,conn,'HISTORICAL_ORDER_STOCK_BASELINE',
    {orderId,createdAt:date??null,cutoverAt:conn.cutoverAt},undefined,orderId);
   await onlineStatus(env,conn,order,'not_mapped',total);
   return;
  }
 }

 const incoming=new Set<string>();
 type Effect={line:RemoteOrderLine;mapping:ApprovedMapping;storeId:string;old:OrderLineRow|undefined;desired:number;fingerprint:string;};
 const effects:Effect[]=[];
 let state=paid?'applied':'not_paid';
 if(paid&&!conn.storeId)state='not_mapped';
 for(const line of order.line_items){
  if(!integerId(line.id)||!integerId(line.product_id)||!Number.isSafeInteger(line.quantity)||line.quantity<0)
   throw new WooFault('ORDER_LINE_INVALID',false);
  if(incoming.has(String(line.id)))throw new WooFault('ORDER_LINE_DUPLICATE',false);
  incoming.add(String(line.id));
  const variation=integerId(line.variation_id)?line.variation_id!:0;
  const mapping=await env.DB.prepare(`SELECT id,local_variant_id AS localVariantId,
  fulfillment_store_id AS storeId,state,remote_stock_mode AS stockMode
  FROM woo_mappings WHERE connection_id=? AND remote_product_id=? AND remote_variation_id=?`)
   .bind(conn.id,line.product_id,variation).first<ApprovedMapping>();
  if(!mapping||mapping.state!=='approved'||!mapping.localVariantId){
   state='missing_product';
   await conflict(env,conn,'ORDER_VARIATION_UNMAPPED',{orderId,lineId:line.id,remoteProductId:line.product_id,variation},mapping?.id,orderId);
   break;
  }
  const storeId=existing.get(String(line.id))?.storeId??mapping.storeId??conn.storeId;
  if(!storeId){state='not_mapped';break;}
  const store=await env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?')
   .bind(storeId,conn.organizationId).first();
  if(!store){state='not_mapped';break;}
  const old=existing.get(String(line.id));
  if(old?.appliedQuantity&&((old.variantId!==mapping.localVariantId)||(old.storeId!==storeId))){
   state='stock_conflict';
   await conflict(env,conn,'FULFILLMENT_REMAP_REQUIRES_REVIEW',{orderId,lineId:line.id},mapping.id,orderId);
   break;
  }
  const approved=old?.restockApprovedQuantity??0;
  const refunded=refundsByLine.get(String(line.id))??0;
  if(refunded>line.quantity)throw new WooFault('WOO_REFUND_EXCEEDS_QUANTITY',false);
  if(refunded>approved)
   await conflict(env,conn,'REFUND_RESTOCK_REVIEW_REQUIRED',
    {orderId,lineId:line.id,refunded,approved},mapping.id,orderId);
  if(approved>line.quantity){
   state='stock_conflict';
   await conflict(env,conn,'RESTOCK_EXCEEDS_ORDER',{orderId,lineId:line.id},mapping.id,orderId);
   break;
  }
  // Gross physical deductions are monotonic even if an order was partly
  // returned and the same Woo line later increased. Net/peak are not safe bases.
  const gross=old?.grossAppliedQuantity??0;
  const minimumRetained=Math.max(0,gross-approved);
  const requested=paid?desiredAppliedQuantity(order.status,line.quantity,approved):minimumRetained;
  if(requested<minimumRetained){
   state='stock_conflict';
   await conflict(env,conn,'ORDER_QUANTITY_REDUCED_REVIEW',
    {orderId,lineId:line.id,gross,approved,requested},mapping.id,orderId);
   break;
  }
  const desired=requested;
  const fingerprint=await sha256(JSON.stringify({line,storeId,desired,mode:order.status}));
  effects.push({line,mapping,storeId,old,desired,fingerprint});
 }
 for(const old of priorLines.results){
  if(old.appliedQuantity>0&&!incoming.has(old.remoteLineId)){
   state='stock_conflict';
   await conflict(env,conn,'ORDER_LINE_REMOVED',{orderId,lineId:old.remoteLineId},undefined,orderId);
  }
 }
 if(state!=='applied'&&state!=='not_paid'){
  await onlineStatus(env,conn,order,state,total);
  return;
 }
 const timestamp=Math.floor(Date.now()/1000);
 const changedEffects=effects.filter(e=>e.desired!==(e.old?.appliedQuantity??0));
 const costStateMap=new Map<string,{quantity:number;totalCostMinor:number;avgCostMinor:number;variantCostMinor:number}>();
 if(changedEffects.length>0){
  const vIds=[...new Set(changedEffects.map(e=>e.mapping.localVariantId))];
  const marks=vIds.map(()=>'?').join(',');
  const [vRows,sbRows]=await Promise.all([
   env.DB.prepare(`SELECT id,cost_minor AS costMinor FROM variants WHERE organization_id=? AND id IN (${marks})`)
    .bind(conn.organizationId,...vIds).all<{id:string;costMinor:number}>(),
   env.DB.prepare(`SELECT store_id AS storeId,variant_id AS variantId,quantity,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor
    FROM stock_balances WHERE organization_id=? AND variant_id IN (${marks})`)
    .bind(conn.organizationId,...vIds).all<{storeId:string;variantId:string;quantity:number;totalCostMinor:number;avgCostMinor:number}>()
  ]);
  const vCost=new Map(vRows.results.map(v=>[v.id,Number(v.costMinor??0)]));
  for(const e of changedEffects){
   const k=`${e.storeId}:${e.mapping.localVariantId}`;
   if(!costStateMap.has(k)){
    const sb=sbRows.results.find(r=>r.storeId===e.storeId&&r.variantId===e.mapping.localVariantId);
    costStateMap.set(k,{
     quantity:Number(sb?.quantity??0),
     totalCostMinor:Number(sb?.totalCostMinor??0),
     avgCostMinor:Number(sb?.avgCostMinor??0),
     variantCostMinor:vCost.get(e.mapping.localVariantId)??0,
    });
   }
  }
 }
 const statements:D1PreparedStatement[]=[];
 const newOrderId=previous?.id??crypto.randomUUID();
 statements.push(env.DB.prepare(`INSERT INTO online_orders
 (id,organization_id,connection_id,external_order_id,fulfillment_store_id,status,currency,total_minor,stock_state,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(connection_id,external_order_id) DO UPDATE SET
 status=excluded.status,stock_state=excluded.stock_state,total_minor=excluded.total_minor,updated_at=excluded.updated_at`)
 .bind(newOrderId,conn.organizationId,conn.id,orderId,conn.storeId,order.status,order.currency,
  total,state,timestamp,timestamp));
 for(const effect of effects){
  const {line,mapping,storeId,old,desired,fingerprint}=effect,remoteLineId=String(line.id);
  statements.push(env.DB.prepare(`INSERT INTO woo_order_lines(
   id,organization_id,connection_id,remote_order_id,remote_line_id,remote_product_id,remote_variation_id,
   mapping_id,variant_id,store_id,ordered_quantity,refunded_quantity,applied_quantity,last_fingerprint,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)
   ON CONFLICT(connection_id,remote_order_id,remote_line_id) DO UPDATE SET
   ordered_quantity=excluded.ordered_quantity,refunded_quantity=excluded.refunded_quantity,
   last_fingerprint=excluded.last_fingerprint,updated_at=excluded.updated_at`)
   .bind(old?.id??crypto.randomUUID(),conn.organizationId,conn.id,orderId,remoteLineId,
    line.product_id,integerId(line.variation_id)?line.variation_id:0,mapping.id,mapping.localVariantId,
    storeId,line.quantity,refundsByLine.get(remoteLineId)??0,fingerprint,timestamp));
  const before=old?.appliedQuantity??0;
  if(desired===before)continue;
  const effectId=crypto.randomUUID(),movementId=crypto.randomUUID(),delta=before-desired;
  const cs=costStateMap.get(`${storeId}:${mapping.localVariantId}`);
  const fallbackUnit=cs?(cs.avgCostMinor>0?cs.avgCostMinor:cs.variantCostMinor):0;
  let unitCostMinor=fallbackUnit,costDeltaMinor=0;
  if(delta<0){
   const out=allocateCogsOutflow(cs?.quantity??0,cs?.totalCostMinor??0,-delta,fallbackUnit);
   unitCostMinor=out.unitCostMinor;
   costDeltaMinor=-out.totalCostMinor;
   if(cs){cs.quantity=Math.max(0,cs.quantity+delta);cs.totalCostMinor=Math.max(0,cs.totalCostMinor+costDeltaMinor);}
  }else if(delta>0){
   const addBig=BigInt(delta)*BigInt(fallbackUnit);
   costDeltaMinor=Number(addBig>BigInt(Number.MAX_SAFE_INTEGER)?BigInt(Number.MAX_SAFE_INTEGER):addBig);
   if(cs){cs.quantity+=delta;cs.totalCostMinor+=costDeltaMinor;}
  }
  statements.push(env.DB.prepare(`INSERT INTO stock_movements
   (id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`)
   .bind(movementId,conn.organizationId,storeId,mapping.localVariantId,delta,'woo2_order_effect',effectId,unitCostMinor,costDeltaMinor,timestamp));
  statements.push(env.DB.prepare(`INSERT INTO woo_stock_effects
   (id,organization_id,connection_id,remote_order_id,remote_line_id,movement_id,delta,
    resulting_applied_quantity,snapshot_hash,created_at,before_applied_quantity)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
   .bind(effectId,conn.organizationId,conn.id,orderId,remoteLineId,movementId,delta,desired,fingerprint,timestamp,before));
 }
 try{await env.DB.batch(statements);}catch(error){
  const text=String(error);
  if(text.includes('INSUFFICIENT_STOCK')||text.includes('WOO_EFFECT_STALE')||
   text.includes('UNTRACKED_STOCK_MOVEMENT')||
   text.includes('UNIQUE constraint')||text.includes('constraint failed')){
   await conflict(env,conn,'ORDER_STOCK_CONFLICT',{orderId},undefined,orderId);
   throw new WooFault('ORDER_STOCK_CONFLICT',false);
  }
  throw error;
 }
}

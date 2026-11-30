import type {Bindings} from './types';
import { conflict,discover,enqueueWoo,fetchProduct,loadWoo,remote,WooFault,type WooConnection } from './woo-connection';
import { reconcileOrder } from './woo-orders';
import {retryDelaySeconds,integerId} from './woo-model';

const unix=()=>Math.floor(Date.now()/1000);
type Job={
 id:string;connectionId:string;kind:string;targetId:string|null;payloadJson:string;
 attempts:number;leaseToken:string|null;
};
type Inbox={id:string;connectionId:string;eventType:string;payloadJson:string;attempts:number;leaseToken:string|null};
type Outbox={id:string;connectionId:string;mappingId:string;storeId:string;desiredQuantity:number;localStockVersion:number;attempts:number;leaseToken:string|null};
type WorkItem=Job|Inbox|Outbox;

async function claim(env:Bindings,table:'woo_jobs'|'sync_inbox'|'woo_outbox'):Promise<Record<string,unknown>|null>{
 const ts=unix();
 const allowed=table==='woo_jobs'?
  "AND (s.state='active' OR (s.state='paused' AND j.kind IN ('product','discover_products')))":
  "AND s.state='active'";
 const sql=table==='woo_jobs'?
  `SELECT j.id,j.connection_id AS connectionId,j.kind,j.target_id AS targetId,
  j.payload_json AS payloadJson,j.attempts FROM woo_jobs j
  JOIN woo_settings s ON s.connection_id=j.connection_id
  JOIN integration_connections c ON c.id=j.connection_id AND c.state='connected'
  WHERE ((j.state IN ('pending','retry') AND j.next_attempt_at<=?) OR
   (j.state='leased' AND j.lease_until<?)) ${allowed}
  ORDER BY j.next_attempt_at,j.created_at LIMIT 1`:
  table==='sync_inbox'?
  `SELECT j.id,j.connection_id AS connectionId,j.event_type AS eventType,j.payload_json AS payloadJson,j.attempts
  FROM sync_inbox j JOIN woo_settings s ON s.connection_id=j.connection_id
  JOIN integration_connections c ON c.id=j.connection_id AND c.state='connected'
  WHERE ((j.state IN ('pending','retry') AND j.next_attempt_at<=?) OR
   (j.state='processing' AND j.lease_until<?)) ${allowed}
  ORDER BY j.created_at LIMIT 1`:
  `SELECT j.id,j.connection_id AS connectionId,j.mapping_id AS mappingId,j.store_id AS storeId,
  j.desired_quantity AS desiredQuantity,j.local_stock_version AS localStockVersion,j.attempts
  FROM woo_outbox j JOIN woo_settings s ON s.connection_id=j.connection_id
  JOIN integration_connections c ON c.id=j.connection_id AND c.state='connected'
  WHERE ((j.state IN ('pending','retry') AND j.next_attempt_at<=?) OR
   (j.state='leased' AND j.lease_until<?)) ${allowed}
  ORDER BY j.next_attempt_at,j.created_at LIMIT 1`;
 const candidate=await env.DB.prepare(sql).bind(ts,ts).first<Record<string,unknown>>();
 if(!candidate)return null;
 const token=crypto.randomUUID(),processing=table==='sync_inbox'?'processing':'leased';
 const ret=await env.DB.prepare(`UPDATE ${table} SET state=?,lease_token=?,lease_until=?,attempts=attempts+1
 WHERE id=? AND ((state IN ('pending','retry') AND next_attempt_at<=?)
 OR (state IN ('leased','processing') AND lease_until<?))`)
 .bind(processing,token,ts+180,candidate.id,ts,ts).run();
 if(ret.meta.changes!==1)return null;
 return {...candidate,attempts:Number(candidate.attempts)+1,leaseToken:token};
}
async function complete(env:Bindings,table:string,row:WorkItem){
 await env.DB.prepare(`UPDATE ${table} SET state=?,lease_token=NULL,lease_until=NULL,
 ${table==='sync_inbox'?'processed_at=?':'updated_at=?'}
 WHERE id=? AND lease_token=?`).bind(table==='sync_inbox'?'processed':'done',unix(),row.id,row.leaseToken).run();
}
async function failed(env:Bindings,table:'sync_inbox'|'woo_jobs'|'woo_outbox',row:WorkItem,error:unknown){
 const fault=error instanceof WooFault?error:new WooFault('WOO_PROCESS_FAILED',true);
 const retry=fault.retryable&&row.attempts<8;
 const state=retry?'retry':'dead',next=unix()+retryDelaySeconds(row.attempts-1,Math.random()*.3-.15);
 const result=await env.DB.prepare(`UPDATE ${table} SET state=?,next_attempt_at=?,
 lease_token=NULL,lease_until=NULL,${table==='sync_inbox'?'failure=?':'last_error=?'}
 WHERE id=? AND lease_token=?`).bind(state,next,fault.code,row.id,row.leaseToken).run();
 if(result.meta.changes!==1)return;
 if(!retry){
  const conn=await loadWoo(env,row.connectionId);
  await env.DB.prepare(`INSERT INTO woo_dead_letters
   (id,organization_id,connection_id,source_kind,source_id,error_code,attempts,created_at)
   VALUES(?,?,?,?,?,?,?,?)
   ON CONFLICT(connection_id,source_kind,source_id) DO UPDATE SET
   error_code=excluded.error_code,attempts=excluded.attempts`)
   .bind(crypto.randomUUID(),conn.organizationId,conn.id,table,row.id,fault.code,row.attempts,unix()).run();
 }
 if(['WOO_REMOTE_AUTH','WOO_EGRESS_SECURITY','UNSAFE_DNS_RESULT'].includes(fault.code)){
  await env.DB.prepare(`UPDATE woo_settings SET state='quarantined',last_error_code=?,updated_at=?
  WHERE connection_id=?`).bind(fault.code,unix(),row.connectionId).run();
 }
}
async function inboxWork(env:Bindings,item:Inbox):Promise<void>{
 const conn=await loadWoo(env,item.connectionId);
 let payload:{id?:unknown};
 try{payload=JSON.parse(item.payloadJson) as {id?:unknown};}
 catch{throw new WooFault('INVALID_WEBHOOK_PAYLOAD',false);}
 if(!integerId(payload.id))throw new WooFault('INVALID_WEBHOOK_OBJECT',false);
 if(/^product\.(created|updated|deleted)$/.test(item.eventType))
  await enqueueWoo(env,conn,'product',String(payload.id));
 else if(/^order\.(created|updated|deleted)$/.test(item.eventType))
  await enqueueWoo(env,conn,'order',String(payload.id));
 else throw new WooFault('UNSUPPORTED_WEBHOOK_TOPIC',false);
}
async function jobWork(env:Bindings,item:Job):Promise<void>{
 const conn=await loadWoo(env,item.connectionId);
 const target=Number(item.targetId);
 const payload=JSON.parse(item.payloadJson||'{}') as {page?:number};
 if(item.kind==='product'){
  if(!integerId(target))throw new WooFault('INVALID_JOB_TARGET',false);
  try{await fetchProduct(env,conn,target);}
  catch(err){
   if(err instanceof WooFault&&err.code==='WOO_REMOTE_404'){
    await env.DB.prepare(`UPDATE woo_mappings SET state='archived',updated_at=?
     WHERE connection_id=? AND remote_product_id=?`).bind(unix(),conn.id,target).run();
    return;
   }
   throw err;
  }
 }else if(item.kind==='order'){
  if(!integerId(target))throw new WooFault('INVALID_JOB_TARGET',false);
  await reconcileOrder(env,conn,target);
 }else if(item.kind==='discover_products'||item.kind==='discover_orders'||item.kind==='reconcile'){
  const page=Number(payload.page??target??1);
  if(!Number.isInteger(page)||page<1||page>10000)throw new WooFault('INVALID_PAGE',false);
  if(item.kind==='reconcile'){
   await enqueueWoo(env,conn,'discover_products','1',{page:1});
   await enqueueWoo(env,conn,'discover_orders','1',{page:1});
  }else await discover(env,conn,item.kind==='discover_products'?'products':'orders',page);
 }else throw new WooFault('UNSUPPORTED_JOB',false);
}
async function outboxWork(env:Bindings,item:Outbox):Promise<void>{
 const conn=await loadWoo(env,item.connectionId);
 const mapping=await env.DB.prepare(`SELECT remote_product_id AS productId,remote_variation_id AS variationId,
 remote_stock_mode AS stockMode,state,local_variant_id AS variantId
 FROM woo_mappings WHERE id=? AND organization_id=? AND connection_id=?`)
  .bind(item.mappingId,conn.organizationId,conn.id).first<{
   productId:number;variationId:number;stockMode:string;state:string;variantId:string
  }>();
 if(!mapping||mapping.state!=='approved'||mapping.stockMode!=='variation')
  throw new WooFault('STOCK_MAPPING_REVIEW_REQUIRED',false);
 const latest=await env.DB.prepare(`SELECT quantity,version FROM stock_balances
 WHERE organization_id=? AND store_id=? AND variant_id=?`)
  .bind(conn.organizationId,item.storeId,mapping.variantId).first<{quantity:number;version:number}>();
 if(!latest)throw new WooFault('NO_STOCK_BALANCE',false);
 if(latest.version!==item.localStockVersion||latest.quantity!==item.desiredQuantity){
  await env.DB.prepare(`UPDATE woo_outbox SET desired_quantity=?,local_stock_version=?,state='pending',
   lease_token=NULL,lease_until=NULL,next_attempt_at=0,updated_at=?
   WHERE id=? AND lease_token=?`).bind(latest.quantity,latest.version,unix(),item.id,item.leaseToken).run();
  return;
 }
 const query=mapping.variationId>0?{
  kind:'variations' as const,id:mapping.productId,variation:mapping.variationId
 }:{kind:'products' as const,id:mapping.productId};
 const response=await remote(env,conn,{...query,method:'PUT',payload:{
  manage_stock:true,stock_quantity:item.desiredQuantity
 }});
 let value:{stock_quantity?:unknown};
 try{value=await response.json() as typeof value;}catch{value={};}
 if(value.stock_quantity!==item.desiredQuantity){
  const verify=await remote(env,conn,query);
  value=await verify.json() as typeof value;
  if(value.stock_quantity!==item.desiredQuantity)throw new WooFault('STOCK_REMOTE_NOT_CONVERGED',true);
 }
 // Version/lease fenced acknowledgement: a concurrent local change supersedes this result.
 await env.DB.prepare(`UPDATE woo_outbox SET state='done',last_confirmed_quantity=?,
 lease_token=NULL,lease_until=NULL,last_error=NULL,updated_at=?
 WHERE id=? AND lease_token=? AND local_stock_version=? AND desired_quantity=?`)
 .bind(item.desiredQuantity,unix(),item.id,item.leaseToken,item.localStockVersion,item.desiredQuantity).run();
}
export async function processWooDue(env:Bindings,budget=9):Promise<{processed:number;failed:number}>{
 let processed=0,errors=0;
 for(let i=0;i<budget;i++){
  const table=i%3===0?'sync_inbox':i%3===1?'woo_jobs':'woo_outbox';
  const row=await claim(env,table);
  if(!row)continue;
  try{
   if(table==='sync_inbox')await inboxWork(env,row as unknown as Inbox);
   else if(table==='woo_jobs')await jobWork(env,row as unknown as Job);
   else await outboxWork(env,row as unknown as Outbox);
   await complete(env,table,row as WorkItem);processed++;
  }catch(error){errors++;await failed(env,table,row as WorkItem,error);}
 }
 return {processed,failed:errors};
}
export async function sweepWoo(env:Bindings):Promise<void>{
 const ts=unix();
 const rows=await env.DB.prepare(`SELECT s.connection_id AS id
 FROM woo_settings s WHERE s.state='active'
  AND (s.last_reconcile_at IS NULL OR s.last_reconcile_at<?) LIMIT 5`).bind(ts-3600).all<{id:string}>();
 for(const row of rows.results){
  const conn=await loadWoo(env,row.id);
  await enqueueWoo(env,conn,'reconcile','1',{page:1});
  await env.DB.prepare('UPDATE woo_settings SET last_reconcile_at=?,updated_at=? WHERE connection_id=?')
   .bind(ts,ts,row.id).run();
 }
 await processWooDue(env,9);
}

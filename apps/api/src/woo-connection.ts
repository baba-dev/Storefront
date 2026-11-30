import {ApiFailure,type Bindings} from './types';
import { sha256 } from './security';
import { wooRequest, type WooCredentials, type WooRequest } from './woo-egress';
import { currencyMinorDigits } from '@storefront/domain';
import { decimalMinor, integerId, normalizeAttributes, type RemoteProduct, type RemoteVariation } from './woo-model';

export type WooConfig = {
 url:string; cipher:{v:1;iv:string;cipher:string};webhookSecret:{v:1;iv:string;cipher:string};
 fieldOwnership:{catalog:'woocommerce';physicalStock:'storefront'};
 fulfillmentStoreId?:string;
};
export type WooConnection={id:string;organizationId:string;state:string;config:WooConfig;storeId:string|null;cutoverAt:number|null;};
export class WooFault extends Error {
 constructor(public readonly code:string,public readonly retryable=true){super(code);this.name='WooFault';}
}
const unb64=(s:string)=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
export async function decryptWoo(env:Bindings,secret:WooConfig['cipher']):Promise<string>{
 if(!env.WOO_ENCRYPTION_KEY||!secret||secret.v!==1)throw new WooFault('WOO_CREDENTIALS_UNAVAILABLE',false);
 const raw=unb64(env.WOO_ENCRYPTION_KEY);
 if(raw.length!==32)throw new WooFault('WOO_CREDENTIALS_UNAVAILABLE',false);
 const key=await crypto.subtle.importKey('raw',new Uint8Array(raw),'AES-GCM',false,['decrypt']);
 return new TextDecoder().decode(await crypto.subtle.decrypt({
  name:'AES-GCM',iv:new Uint8Array(unb64(secret.iv))
 },key,new Uint8Array(unb64(secret.cipher))));
}
export async function loadWoo(env:Bindings,id:string):Promise<WooConnection>{
 const row=await env.DB.prepare(`SELECT c.id,c.organization_id AS organizationId,c.state,
  c.config_json AS configJson,s.state AS syncState,s.fulfillment_store_id AS storeId,
  s.stock_cutover_at AS cutoverAt
  FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
  WHERE c.id=? AND c.provider='woocommerce'`).bind(id).first<{
  id:string;organizationId:string;state:string;configJson:string;syncState:string;storeId:string|null;cutoverAt:number|null
 }>();
 if(!row)throw new WooFault('WOO_CONNECTION_NOT_FOUND',false);
 return {id:row.id,organizationId:row.organizationId,state:row.syncState,
  config:JSON.parse(row.configJson) as WooConfig,storeId:row.storeId,cutoverAt:row.cutoverAt};
}
export async function remote(env:Bindings,conn:WooConnection,input:WooRequest):Promise<Response>{
 // A leased worker may hold stale settings after a pause/reconnect. Recheck
 // before network I/O; D1 triggers also fence subsequent mutations.
 const live=await env.DB.prepare(`SELECT s.state AS syncState
  FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
  WHERE c.id=? AND c.organization_id=? AND c.provider='woocommerce' AND c.state='connected'`)
  .bind(conn.id,conn.organizationId).first<{syncState:string}>();
 if(!live)throw new WooFault('WOO_CONNECTION_SUPERSEDED',false);
 if(live.syncState==='quarantined'||(live.syncState!=='active'&&
    (input.method==='PUT'||input.kind==='orders'||input.kind==='refunds')))
  throw new WooFault('WOO_CONNECTION_PAUSED',false);
 if(conn.state==='quarantined'||(conn.state!=='active'&&(input.method==='PUT'||input.kind==='orders'||input.kind==='refunds')))
  throw new WooFault('WOO_CONNECTION_PAUSED',false);
 const credential=JSON.parse(await decryptWoo(env,conn.config.cipher)) as WooCredentials;
 let res:Response;
 try{res=await wooRequest(env,conn.config.url,credential,input);}
 catch(e){
  if(e instanceof WooFault)throw e;
  if(e instanceof ApiFailure){
   if(['WOO_EGRESS_REJECTED','INVALID_SITE_URL','WOO_EGRESS_INVALID'].includes(e.code))
    throw new WooFault('WOO_EGRESS_SECURITY',false);
   throw new WooFault('WOO_EGRESS_UNAVAILABLE',true);
  }
  throw new WooFault('WOO_EGRESS_UNAVAILABLE',true);
 }
 if(res.status===401||res.status===403)throw new WooFault('WOO_REMOTE_AUTH',false);
 if(res.status===429||res.status===408||res.status>=500)throw new WooFault('WOO_REMOTE_RETRY',true);
 if(!res.ok)throw new WooFault('WOO_REMOTE_'+res.status,false);
 return res;
}
export async function enqueueWoo(env:Bindings,conn:WooConnection,kind:string,targetId:string|null,payload:unknown={},key?:string):Promise<void>{
 const ts=Math.floor(Date.now()/1000),dedupe=key??kind+':'+(targetId??'all');
 await env.DB.prepare(`INSERT INTO woo_jobs(id,organization_id,connection_id,kind,target_id,dedupe_key,payload_json,
   state,attempts,next_attempt_at,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?,'pending',0,?,?,?)
 ON CONFLICT(connection_id,dedupe_key) DO UPDATE SET
 payload_json=excluded.payload_json,
 state=CASE WHEN woo_jobs.state='leased' AND woo_jobs.lease_until>? THEN 'leased' ELSE 'pending' END,
 next_attempt_at=CASE WHEN woo_jobs.state='leased' AND woo_jobs.lease_until>? THEN woo_jobs.next_attempt_at ELSE excluded.next_attempt_at END,
 attempts=CASE WHEN woo_jobs.state='leased' AND woo_jobs.lease_until>? THEN woo_jobs.attempts ELSE 0 END,
 updated_at=excluded.updated_at`).bind(crypto.randomUUID(),conn.organizationId,conn.id,kind,targetId,dedupe,
  JSON.stringify(payload),ts,ts,ts,ts,ts,ts).run();
}
export async function conflict(env:Bindings,conn:WooConnection,code:string,detail:unknown,
 mappingId?:string,orderId?:string):Promise<void>{
 const ts=Math.floor(Date.now()/1000);
 const existing=await env.DB.prepare(`SELECT id FROM woo_conflicts
  WHERE connection_id=? AND state='open' AND code=? AND COALESCE(mapping_id,'')=?
  AND COALESCE(remote_order_id,'')=? LIMIT 1`)
  .bind(conn.id,code,mappingId??'',orderId??'').first();
 if(existing)return;
 await env.DB.prepare(`INSERT INTO woo_conflicts
 (id,organization_id,connection_id,mapping_id,remote_order_id,code,detail_json,created_at)
 VALUES(?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),conn.organizationId,conn.id,
  mappingId??null,orderId??null,code,JSON.stringify(detail).slice(0,3000),ts).run();
}
type ProductDTO=RemoteProduct&RemoteVariation;
async function stageVariant(env:Bindings,conn:WooConnection,product:RemoteProduct,variation:RemoteVariation|null,currency:string):Promise<void>{
 const variationId=variation?.id??0, sku=(variation?.sku||product.sku||'').slice(0,100);
 if(!integerId(product.id)||!Number.isSafeInteger(variationId)||variationId<0)return;
 const name=(variation?product.name+' / '+Object.values(JSON.parse(normalizeAttributes(variation.attributes)) as Record<string,string>).join(' / '):product.name).slice(0,180);
 const price=decimalMinor(variation?.price??product.price,currencyMinorDigits(currency));
 const attributes=normalizeAttributes(variation?.attributes),fingerprint=await sha256(JSON.stringify({
  name,price,sku,attributes,status:variation?.status??product.status
 }));
 // Woo stock management must be opt-in, never inferred from "has a variant".
 // A simple product with manage_stock=false, or a variation with inherited
 // unmanaged stock, must not receive any absolute stock PUT.
 const mode=variation?.manage_stock??product.manage_stock;
 const stockMode=mode==='parent'||
  (product.type==='variable'&&product.manage_stock===true&&variation?.manage_stock!==true)
  ?'parent':mode===true?'variation':'unmanaged';
 const ts=Math.floor(Date.now()/1000);
 const existing=await env.DB.prepare(`SELECT id,state,local_variant_id AS localVariantId
 FROM woo_mappings WHERE connection_id=? AND remote_product_id=? AND remote_variation_id=?`)
  .bind(conn.id,product.id,variationId).first<{id:string;state:string;localVariantId:string|null}>();
 const mappingId=existing?.id??crypto.randomUUID();
 await env.DB.prepare(`INSERT INTO woo_mappings(id,organization_id,connection_id,remote_product_id,remote_variation_id,
 sku,attributes_json,remote_name,remote_price_minor,remote_fingerprint,remote_stock_mode,state,last_seen_at,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending',?,?)
 ON CONFLICT(connection_id,remote_product_id,remote_variation_id) DO UPDATE SET
 sku=excluded.sku,attributes_json=excluded.attributes_json,remote_name=excluded.remote_name,
 remote_price_minor=excluded.remote_price_minor,remote_fingerprint=excluded.remote_fingerprint,
 remote_stock_mode=excluded.remote_stock_mode,last_seen_at=excluded.last_seen_at,updated_at=excluded.updated_at,
 state=CASE WHEN woo_mappings.state='archived' THEN 'pending' ELSE woo_mappings.state END`)
  .bind(mappingId,conn.organizationId,conn.id,product.id,variationId,sku||null,attributes,name,price,
   fingerprint,stockMode,ts,ts).run();
 if(price===null){await conflict(env,conn,'WOO_INVALID_PRICE',{remoteProductId:product.id,variationId},mappingId);return;}
 if(existing?.state==='approved'&&existing.localVariantId){
  try{await env.DB.prepare(`UPDATE variants SET name=?,sku=?,price_minor=?
    WHERE id=? AND organization_id=?`).bind(name,sku||null,price,existing.localVariantId,conn.organizationId).run();}
  catch{await conflict(env,conn,'WOO_CATALOG_COLLISION',{remoteProductId:product.id,variationId},mappingId);}
 }
}
export async function fetchProduct(env:Bindings,conn:WooConnection,remoteId:number):Promise<void>{
 const response=await remote(env,conn,{kind:'products',id:remoteId});
 let product:RemoteProduct;
 try{product=await response.json() as RemoteProduct;}catch{throw new WooFault('WOO_INVALID_JSON',false);}
 if(!integerId(product.id)||typeof product.name!=='string')throw new WooFault('WOO_INVALID_PRODUCT',false);
 const currency=(await env.DB.prepare('SELECT currency FROM organizations WHERE id=?')
  .bind(conn.organizationId).first<{currency:string}>())?.currency??'INR';
 if(product.type==='simple'){await stageVariant(env,conn,product,null,currency);return;}
 if(product.type!=='variable'){
  await conflict(env,conn,'WOO_UNSUPPORTED_PRODUCT',{id:product.id,type:product.type});return;
 }
 const seen=Date.now();let finished=false;
 for(let page=1;page<=20;page++){
  const res=await remote(env,conn,{kind:'variations',id:product.id,page});
  let items:RemoteVariation[];
  try{items=await res.json() as RemoteVariation[];}catch{throw new WooFault('WOO_INVALID_VARIATIONS',false);}
  if(!Array.isArray(items))throw new WooFault('WOO_INVALID_VARIATIONS',false);
  for(const variation of items){if(integerId(variation.id))await stageVariant(env,conn,product,variation,currency);}
  if(items.length<25){finished=true;break;}
 }
 // Do not tombstone a partial pagination result.
 if(finished)await env.DB.prepare(`UPDATE woo_mappings SET state='archived',updated_at=?
  WHERE connection_id=? AND remote_product_id=? AND remote_variation_id>0 AND last_seen_at<?`)
  .bind(Math.floor(Date.now()/1000),conn.id,product.id,Math.floor(seen/1000)).run();
}
export async function discover(env:Bindings,conn:WooConnection,kind:'products'|'orders',page:number):Promise<void>{
 const res=await remote(env,conn,{kind,page});
 let items:unknown;
 try{items=await res.json();}catch{throw new WooFault('WOO_INVALID_JSON',false);}
 if(!Array.isArray(items))throw new WooFault('WOO_INVALID_LIST',false);
 for(const item of items as Array<{id?:number}>){
  if(integerId(item.id))await enqueueWoo(env,conn,kind==='products'?'product':'order',String(item.id));
 }
 const totalPages=Math.min(10000,Number(res.headers.get('X-WP-TotalPages')||page));
 if(items.length===25&&page<totalPages)
  await enqueueWoo(env,conn,kind==='products'?'discover_products':'discover_orders',String(page+1),{page:page+1});
 const ts=Math.floor(Date.now()/1000);
 await env.DB.prepare(`INSERT INTO woo_sync_runs
  (id,organization_id,connection_id,kind,cursor,scanned,updated,conflicts,started_at,completed_at)
  VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(crypto.randomUUID(),conn.organizationId,conn.id,
  kind,String(page),items.length,items.filter((x:{id?:unknown})=>integerId(x.id)).length,
  0,ts,ts).run();
}

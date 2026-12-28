import { Hono } from 'hono';
import * as z from 'zod';
import type {AppEnv,ApiContext} from './types';
import {apiId,asData,fail,jsonBody,now,parseBody,principal,requirePermission,sqlError} from './types';
import {sha256} from './security';
import {approvedWooOrigin,wooRequest} from './woo-egress';
import {conflict,decryptWoo,enqueueWoo,loadWoo,remote,type WooConfig} from './woo-connection';
import {processWooDue} from './woo-runner';
import {fixtureAllowed,fixtureManage} from './woo-fixture';

const woo=new Hono<AppEnv>(),webhook=new Hono<AppEnv>();
const id=z.string().uuid(),positive=z.number().int().positive();
const connectInput=z.object({
 url:z.string().url().max(2048),consumerKey:z.string().min(8).max(300),
 consumerSecret:z.string().min(8).max(300),fulfillmentStoreId:id.optional()
});
const b64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
const unb64=(s:string)=>Uint8Array.from(atob(s),ch=>ch.charCodeAt(0));
async function encrypt(c:ApiContext,value:string):Promise<WooConfig['cipher']>{
 const encoded=c.env.WOO_ENCRYPTION_KEY;
 if(!encoded)fail('SERVICE_NOT_CONFIGURED','WooCommerce encryption key is missing.',503);
 let bytes:Uint8Array;
 try{bytes=unb64(encoded!);}catch{fail('SERVICE_NOT_CONFIGURED','Invalid Woo encryption key.',503);}
 if(bytes!.length!==32)fail('SERVICE_NOT_CONFIGURED','WooCommerce requires a 32-byte key.',503);
 const key=await crypto.subtle.importKey('raw',new Uint8Array(bytes!),'AES-GCM',false,['encrypt']);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv:new Uint8Array(iv)},key,new TextEncoder().encode(value));
 return {v:1,iv:b64(iv),cipher:b64(new Uint8Array(cipher))};
}
async function ownedStore(c:ApiContext,storeId:string):Promise<void>{
 const found=await c.env.DB.prepare('SELECT id FROM stores WHERE id=? AND organization_id=?')
 .bind(storeId,principal(c).organizationId).first();
 if(!found)fail('NOT_FOUND','Fulfillment store does not belong to this organization.',404);
}
async function latest(c:ApiContext){
 const p=principal(c);
 const row=await c.env.DB.prepare(`SELECT c.id FROM integration_connections c
 WHERE c.organization_id=? AND c.provider='woocommerce' AND c.state='connected'
 ORDER BY c.created_at DESC,c.rowid DESC LIMIT 1`)
 .bind(p.organizationId).first<{id:string}>();
 if(!row)fail('NOT_CONNECTED','No WooCommerce connection exists.',404);
 return loadWoo(c.env,row!.id);
}
async function settings(c:ApiContext){
 const conn=await latest(c);
 const row=await c.env.DB.prepare(`SELECT state,fulfillment_store_id AS fulfillmentStoreId,
 last_reconcile_at AS lastReconcileAt,last_error_code AS lastErrorCode
 FROM woo_settings WHERE connection_id=? AND organization_id=?`)
 .bind(conn.id,conn.organizationId).first();
 return {conn,row};
}

// Fixture access requires both an authenticated integration administrator AND
// explicit disposable-development flags; absent from normal production operation.
woo.post('/integrations/woocommerce/__fixture',async c=>{
 requirePermission(c,'integrations:manage');
 if(!fixtureAllowed(c.env))fail('NOT_FOUND','Route not found.',404);
 const body=parseBody(await jsonBody(c),z.object({
  kind:z.enum(['reset','order','variation','fail','state']),payload:z.unknown().optional()
 }));
 return c.json(asData(await fixtureManage(c.env,body.kind,body.payload??{})));
});
woo.post('/integrations/woocommerce/connect',async c=>{
 const p=requirePermission(c,'integrations:manage'),body=parseBody(await jsonBody(c),connectInput);
 const origin=approvedWooOrigin(body.url);
 if(body.fulfillmentStoreId)await ownedStore(c,body.fulfillmentStoreId);
 // No direct Worker fetch; connect fails closed unless the TLS/DNS-pinned gateway is provisioned.
 const check=await wooRequest(c.env,origin,body,{kind:'products',page:1});
 if(!check.ok)fail('WOO_REJECTED','WooCommerce rejected connection credentials.',422);
 const connectionId=apiId(),secret=b64(crypto.getRandomValues(new Uint8Array(32))),ts=now();
 const config:WooConfig={url:origin,cipher:await encrypt(c,JSON.stringify({
  consumerKey:body.consumerKey,consumerSecret:body.consumerSecret
 })),webhookSecret:await encrypt(c,secret),
 fieldOwnership:{catalog:'woocommerce',physicalStock:'storefront'},fulfillmentStoreId:body.fulfillmentStoreId};
 try{await c.env.DB.batch([
  // Supersede old credentials and outbound synchronization in the same D1 transaction.
  c.env.DB.prepare(`UPDATE woo_settings SET state='paused',last_error_code='CONNECTION_SUPERSEDED',
   updated_at=? WHERE organization_id=? AND state<>'quarantined'`).bind(ts,p.organizationId),
  c.env.DB.prepare(`UPDATE integration_connections SET state='replaced'
   WHERE organization_id=? AND provider='woocommerce' AND state='connected'`).bind(p.organizationId),
  c.env.DB.prepare(`INSERT INTO integration_connections
   (id,organization_id,provider,state,config_json,created_at) VALUES(?,?,?,?,?,?)`)
  .bind(connectionId,p.organizationId,'woocommerce','connected',JSON.stringify(config),ts),
  c.env.DB.prepare(`INSERT INTO woo_settings
   (connection_id,organization_id,state,fulfillment_store_id,created_at,updated_at)
   VALUES(?,?,'paused',?,?,?)`)
  .bind(connectionId,p.organizationId,body.fulfillmentStoreId??null,ts,ts),
  c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at)
  VALUES(?,?,?,?,?,?)`).bind(apiId(),p.organizationId,p.userId,'woocommerce.connected',connectionId,ts)
 ]);}catch(error){sqlError(error);}
 const endpoint=new URL(c.req.url).origin+'/api/v1/webhooks/woocommerce/'+connectionId;
 return c.json(asData({id:connectionId,status:'connected',syncState:'paused',siteUrl:origin,
  webhookEndpoint:endpoint,webhookSecret:secret,webhookSetupRequired:true,
  fulfillmentStoreId:body.fulfillmentStoreId??null,fieldOwnership:config.fieldOwnership}),201);
});
woo.post('/integrations/woocommerce/rotate-webhook-secret',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state==='active')fail('WOO_PAUSE_REQUIRED',
  'Pause synchronization before rotating the webhook secret.',409);
 const secret=b64(crypto.getRandomValues(new Uint8Array(32)));
 const config:WooConfig={...conn.config,webhookSecret:await encrypt(c,secret)};
 const ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare("UPDATE integration_connections SET config_json=? WHERE id=? AND organization_id=? AND state='connected'")
   .bind(JSON.stringify(config),conn.id,p.organizationId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'woocommerce.webhook_secret_rotated',conn.id,ts)
 ]);
 return c.json(asData({webhookEndpoint:new URL(c.req.url).origin+
   '/api/v1/webhooks/woocommerce/'+conn.id,webhookSecret:secret}));
});
woo.get('/integrations/woocommerce/status',async c=>{
 requirePermission(c,'integrations:manage');const {conn,row}=await settings(c);
 const counts=await Promise.all([
  c.env.DB.prepare("SELECT COUNT(*) AS n FROM sync_inbox WHERE connection_id=? AND state NOT IN ('processed','dead')").bind(conn.id).first<{n:number}>(),
  c.env.DB.prepare("SELECT COUNT(*) AS n FROM woo_outbox WHERE connection_id=? AND state NOT IN ('done','dead')").bind(conn.id).first<{n:number}>(),
  c.env.DB.prepare("SELECT COUNT(*) AS n FROM woo_mappings WHERE connection_id=? AND state='pending'").bind(conn.id).first<{n:number}>(),
  c.env.DB.prepare("SELECT COUNT(*) AS n FROM woo_conflicts WHERE connection_id=? AND state='open'").bind(conn.id).first<{n:number}>()
 ]);
 return c.json(asData({id:conn.id,status:'connected',syncState:conn.state,siteUrl:conn.config.url,
  fieldOwnership:conn.config.fieldOwnership,fulfillmentStoreId:conn.storeId,
  pendingWebhookEvents:Number(counts[0]?.n??0),pendingOutbox:Number(counts[1]?.n??0),
  pendingMappings:Number(counts[2]?.n??0),openConflicts:Number(counts[3]?.n??0),
  lastSyncAt:(row as {lastReconcileAt:number|null}|null)?.lastReconcileAt??null,
  lastErrorCode:(row as {lastErrorCode:string|null}|null)?.lastErrorCode??null
 }));
});
woo.patch('/integrations/woocommerce/settings',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const body=parseBody(await jsonBody(c),z.object({fulfillmentStoreId:id.nullable()}));
 if(body.fulfillmentStoreId)await ownedStore(c,body.fulfillmentStoreId);
 if(conn.state==='active')fail('WOO_PAUSE_REQUIRED','Pause synchronization before changing fulfillment mapping.',409);
 const ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE woo_settings SET fulfillment_store_id=?,updated_at=? WHERE connection_id=? AND organization_id=?')
  .bind(body.fulfillmentStoreId,ts,conn.id,p.organizationId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'woocommerce.fulfillment_changed',conn.id,JSON.stringify(body),ts)
 ]);
 return c.json(asData({fulfillmentStoreId:body.fulfillmentStoreId,state:conn.state}));
});
woo.post('/integrations/woocommerce/pause',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 await c.env.DB.prepare("UPDATE woo_settings SET state='paused',updated_at=? WHERE connection_id=? AND organization_id=?")
 .bind(now(),conn.id,p.organizationId).run();
 return c.json(asData({state:'paused'}));
});
woo.post('/integrations/woocommerce/resume',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(!c.env.WOO_EGRESS_GATEWAY_URL||!c.env.WOO_EGRESS_GATEWAY_SECRET)
  fail('WOO_EGRESS_UNAVAILABLE','Verified outbound egress must be configured first.',503);
 if(!conn.storeId)fail('FULFILLMENT_STORE_REQUIRED','Choose a fulfillment store.',422);
 await ownedStore(c,conn.storeId);
 const approved=await c.env.DB.prepare("SELECT COUNT(*) AS n FROM woo_mappings WHERE connection_id=? AND state='approved'")
 .bind(conn.id).first<{n:number}>();
 if(!approved?.n)fail('MAPPING_REVIEW_REQUIRED','Approve at least one variation mapping first.',422);
 const ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare("UPDATE woo_settings SET state='active',stock_cutover_at=COALESCE(stock_cutover_at,?),last_error_code=NULL,updated_at=? WHERE connection_id=?")
  .bind(ts,ts,conn.id),
  c.env.DB.prepare(`INSERT INTO woo_outbox(id,organization_id,connection_id,mapping_id,store_id,
   desired_quantity,local_stock_version,state,next_attempt_at,created_at,updated_at)
   SELECT lower(hex(randomblob(16))),m.organization_id,m.connection_id,m.id,b.store_id,
    b.quantity,b.version,'pending',?,?,?
   FROM woo_mappings m JOIN stock_balances b ON b.organization_id=m.organization_id
    AND b.variant_id=m.local_variant_id
   WHERE m.connection_id=? AND m.state='approved' AND m.remote_stock_mode='variation'
    AND COALESCE(m.fulfillment_store_id,?)=b.store_id
   ON CONFLICT(connection_id,mapping_id,store_id) DO UPDATE SET
    state='pending',next_attempt_at=excluded.next_attempt_at,
    desired_quantity=excluded.desired_quantity,local_stock_version=excluded.local_stock_version,
    updated_at=excluded.updated_at`).bind(ts,ts,ts,conn.id,conn.storeId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'woocommerce.resumed',conn.id,ts)
 ]);
 await enqueueWoo(c.env,{...conn,state:'active'},'reconcile','1',{page:1});
 return c.json(asData({state:'active'}));
});
woo.post('/integrations/woocommerce/sync',async c=>{
 requirePermission(c,'integrations:manage');const conn=await latest(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 if(conn.state==='quarantined')fail('WOO_QUARANTINED','Resolve integration security issue first.',409);
 await enqueueWoo(c.env,conn,'discover_products',String(body.page),{page:body.page});
 return c.json(asData({queued:true,page:body.page}),202);
});
woo.post('/integrations/woocommerce/sync-orders',async c=>{
 requirePermission(c,'integrations:manage');const conn=await latest(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 if(conn.state!=='active')fail('WOO_PAUSED','Activate reviewed integration before importing orders.',409);
 await enqueueWoo(c.env,conn,'discover_orders',String(body.page),{page:body.page});
 return c.json(asData({queued:true,page:body.page}),202);
});
woo.post('/integrations/woocommerce/reconciliation/run',async c=>{
 requirePermission(c,'integrations:manage');const conn=await latest(c);
 if(conn.state!=='active')fail('WOO_PAUSED','Activate integration to reconcile.',409);
 await enqueueWoo(c.env,conn,'reconcile','1',{page:1});
 return c.json(asData({queued:true}),202);
});
woo.get('/integrations/woocommerce/mappings',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const q=c.req.query('state');if(q&&!['pending','approved','conflict','archived'].includes(q))
  fail('VALIDATION_ERROR','Invalid mapping state.',422);
 const rows=await c.env.DB.prepare(`SELECT id,remote_product_id AS remoteProductId,
 remote_variation_id AS remoteVariationId,remote_name AS remoteName,sku,attributes_json AS attributesJson,
 remote_price_minor AS remotePriceMinor,remote_stock_mode AS remoteStockMode,state,
 local_product_id AS localProductId,local_variant_id AS localVariantId,
 fulfillment_store_id AS fulfillmentStoreId,last_seen_at AS lastSeenAt
 FROM woo_mappings WHERE connection_id=? AND organization_id=?
 AND (? IS NULL OR state=?) ORDER BY remote_product_id,remote_variation_id LIMIT 250`)
 .bind(conn.id,p.organizationId,q??null,q??null).all();
 return c.json(asData(rows.results));
});
woo.post('/integrations/woocommerce/mappings/:id/approve',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state==='active')fail('WOO_PAUSE_REQUIRED','Pause synchronization before editing mappings.',409);
 const body=parseBody(await jsonBody(c),z.object({
  localVariantId:id.optional(),fulfillmentStoreId:id.optional()
 }));
 if(body.fulfillmentStoreId)await ownedStore(c,body.fulfillmentStoreId);
 const row=await c.env.DB.prepare(`SELECT id,remote_product_id AS remoteProductId,remote_variation_id AS remoteVariationId,
 remote_name AS remoteName,sku,remote_price_minor AS priceMinor,state,
 local_variant_id AS currentVariantId,remote_stock_mode AS stockMode
 FROM woo_mappings WHERE id=? AND connection_id=? AND organization_id=?`)
 .bind(c.req.param('id'),conn.id,p.organizationId).first<{
  id:string;remoteProductId:number;remoteVariationId:number;remoteName:string;sku:string|null;
  priceMinor:number|null;state:string;currentVariantId:string|null;stockMode:string
 }>();
 if(!row||row.state==='archived')fail('NOT_FOUND','Mapping not available.',404);
 if(row.state==='approved')return c.json(asData({id:row.id,state:'approved',
  localVariantId:row.currentVariantId,created:false}));
 if(row.priceMinor===null)fail('MAPPING_PRICE_INVALID','Resolve remote price before approving.',422);
 if(row.stockMode==='parent')fail('PARENT_MANAGED_STOCK',
  'Woo parent-managed stock cannot safely map to variation-specific physical stock. Configure variation-managed stock in Woo first.',409);
 let variant=body.localVariantId,productId:string,created=false;
 const ts=now(),statements:D1PreparedStatement[]=[];
 if(variant){
  const v=await c.env.DB.prepare('SELECT product_id AS productId FROM variants WHERE id=? AND organization_id=?')
   .bind(variant,p.organizationId).first<{productId:string}>();
  if(!v)fail('NOT_FOUND','Local variant is not in this business.',404);
  productId=v.productId;
 }else{
  const parent=await c.env.DB.prepare(`SELECT local_product_id AS productId FROM woo_mappings
   WHERE connection_id=? AND organization_id=? AND remote_product_id=?
   AND state='approved' AND local_product_id IS NOT NULL LIMIT 1`)
   .bind(conn.id,p.organizationId,row.remoteProductId).first<{productId:string}>();
  productId=parent?.productId??apiId();
  if(!parent)statements.push(c.env.DB.prepare(`INSERT INTO products
   (id,organization_id,name,status,created_at) VALUES(?,?,?,?,?)`)
   .bind(productId,p.organizationId,row.remoteName.split(' / ')[0]!.slice(0,180),'active',ts));
  variant=apiId();created=true;
  statements.push(c.env.DB.prepare(`INSERT INTO variants(id,organization_id,product_id,sku,name,
   price_minor,cost_minor,currency,track_stock) VALUES(?,?,?,?,?,?,?,?,?)`)
  .bind(variant,p.organizationId,productId,row.sku,row.remoteName,row.priceMinor,0,
   (await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId)
   .first<{currency:string}>())?.currency??'INR',1));
 }
 statements.push(c.env.DB.prepare(`UPDATE woo_mappings
  SET local_product_id=?,local_variant_id=?,fulfillment_store_id=?,state='approved',updated_at=?
  WHERE id=? AND connection_id=? AND organization_id=?`)
  .bind(productId,variant,body.fulfillmentStoreId??null,ts,row.id,conn.id,p.organizationId));
 statements.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
 .bind(apiId(),p.organizationId,p.userId,'woocommerce.mapping_approved',row.id,
  JSON.stringify({localVariantId:variant,created,fulfillmentStoreId:body.fulfillmentStoreId}),ts));
 try{await c.env.DB.batch(statements);}catch(err){sqlError(err);}
 return c.json(asData({id:row.id,state:'approved',localProductId:productId,localVariantId:variant,created}));
});
woo.post('/integrations/woocommerce/mappings/:id/remap',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state==='active')fail('WOO_PAUSE_REQUIRED','Pause the connection before changing an approved mapping.',409);
 const body=parseBody(await jsonBody(c),z.object({localVariantId:id,reason:z.string().trim().min(3).max(250)}));
 const mappingId=c.req.param('id');
 const old=await c.env.DB.prepare(`SELECT id,local_variant_id AS variantId,state,
 remote_product_id AS productId,remote_variation_id AS variationId FROM woo_mappings
 WHERE id=? AND connection_id=? AND organization_id=?`)
 .bind(mappingId,conn.id,p.organizationId).first<{
  id:string;variantId:string|null;state:string;productId:number;variationId:number
 }>();
 if(!old||old.state!=='approved')fail('NOT_FOUND','Approved mapping not found.',404);
 const v=await c.env.DB.prepare('SELECT product_id AS productId FROM variants WHERE id=? AND organization_id=?')
 .bind(body.localVariantId,p.organizationId).first<{productId:string}>();
 if(!v)fail('NOT_FOUND','Target variant not found in this business.',404);
 if(old.variantId===body.localVariantId)return c.json(asData({id:mappingId,state:'approved',unchanged:true}));
 const historic=await c.env.DB.prepare(`SELECT e.id FROM woo_stock_effects e
 JOIN woo_order_lines l ON l.connection_id=e.connection_id
  AND l.remote_order_id=e.remote_order_id AND l.remote_line_id=e.remote_line_id
 WHERE e.connection_id=? AND e.organization_id=? AND l.mapping_id=? LIMIT 1`)
 .bind(conn.id,p.organizationId,mappingId).first();
 if(historic)fail('MAPPING_HAS_STOCK_HISTORY',
  'Historical stock effects exist. Resolve them explicitly before changing this variation mapping.',409);
 const ts=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE woo_mappings SET local_variant_id=?,local_product_id=?,updated_at=?
    WHERE id=? AND connection_id=? AND organization_id=? AND state='approved'`)
   .bind(body.localVariantId,v.productId,ts,mappingId,conn.id,p.organizationId),
  c.env.DB.prepare(`UPDATE woo_order_lines SET variant_id=?,updated_at=?
    WHERE mapping_id=? AND organization_id=? AND connection_id=? AND applied_quantity=0`)
   .bind(body.localVariantId,ts,mappingId,p.organizationId,conn.id),
  c.env.DB.prepare(`INSERT INTO audit_log
   (id,organization_id,actor_id,action,target_id,detail_json,created_at)
   VALUES(?,?,?,?,?,?,?)`)
   .bind(apiId(),p.organizationId,p.userId,'woocommerce.mapping_remapped',mappingId,
    JSON.stringify({oldVariantId:old.variantId,newVariantId:body.localVariantId,reason:body.reason}),ts)
 ]);}catch(error){sqlError(error);}
 return c.json(asData({id:mappingId,state:'approved',localVariantId:body.localVariantId}));
});
woo.get('/integrations/woocommerce/conflicts',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,mapping_id AS mappingId,remote_order_id AS remoteOrderId,
 code,detail_json AS detailJson,state,created_at AS createdAt FROM woo_conflicts
 WHERE connection_id=? AND organization_id=? AND state='open' ORDER BY created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.post('/integrations/woocommerce/conflicts/:id/resolve',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const body=parseBody(await jsonBody(c),z.object({resolution:z.string().trim().min(3).max(250)}));
 const row=await c.env.DB.prepare(`SELECT id,remote_order_id AS remoteOrderId
 FROM woo_conflicts WHERE id=? AND connection_id=? AND organization_id=? AND state='open'`)
 .bind(c.req.param('id'),conn.id,p.organizationId).first<{id:string;remoteOrderId:string|null}>();
 if(!row)fail('NOT_FOUND','Conflict not found.',404);
 await c.env.DB.batch([
  c.env.DB.prepare("UPDATE woo_conflicts SET state='resolved',resolution=?,actor_id=?,resolved_at=? WHERE id=?")
  .bind(body.resolution,p.userId,now(),row.id),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'woocommerce.conflict_resolved',row.id,JSON.stringify(body),now())
 ]);
 if(row.remoteOrderId&&conn.state==='active')
  await enqueueWoo(c.env,conn,'order',row.remoteOrderId);
 return c.json(asData({id:row.id,state:'resolved'}));
});
woo.get('/integrations/woocommerce/orders',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,external_order_id AS externalOrderId,
 fulfillment_store_id AS fulfillmentStoreId,status,currency,total_minor AS totalMinor,
 stock_state AS stockState,created_at AS createdAt,updated_at AS updatedAt
 FROM online_orders WHERE connection_id=? AND organization_id=? ORDER BY created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.get('/integrations/woocommerce/orders/:id',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const lines=await c.env.DB.prepare(`SELECT remote_line_id AS remoteLineId,remote_product_id AS productId,
 remote_variation_id AS variationId,variant_id AS variantId,store_id AS storeId,
 ordered_quantity AS orderedQuantity,refunded_quantity AS refundedQuantity,
 applied_quantity AS appliedQuantity,restock_approved_quantity AS restockApprovedQuantity,
 gross_applied_quantity AS grossAppliedQuantity
 FROM woo_order_lines WHERE organization_id=? AND connection_id=? AND remote_order_id=?`)
 .bind(p.organizationId,conn.id,c.req.param('id')).all();
 return c.json(asData(lines.results));
});
woo.post('/integrations/woocommerce/orders/:id/lines/:lineId/restock',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state!=='active')fail('WOO_PAUSED','Activate integration to reconcile restock.',409);
 const body=parseBody(await jsonBody(c),z.object({quantity:z.number().int().min(0).max(100000)}));
 const row=await c.env.DB.prepare(`SELECT ordered_quantity AS orderedQuantity,applied_quantity AS appliedQuantity,
   refunded_quantity AS refundedQuantity,gross_applied_quantity AS grossAppliedQuantity FROM woo_order_lines WHERE organization_id=? AND connection_id=? AND remote_order_id=? AND remote_line_id=?`)
 .bind(p.organizationId,conn.id,c.req.param('id'),c.req.param('lineId'))
 .first<{orderedQuantity:number;appliedQuantity:number;refundedQuantity:number;grossAppliedQuantity:number}>();
 if(!row)fail('NOT_FOUND','Online order line not found.',404);
 if(body.quantity>row.orderedQuantity)fail('INVALID_RESTOCK','Restock cannot exceed purchased quantity.',422);
 if(body.quantity>row.grossAppliedQuantity)
  fail('RESTOCK_NOT_APPLIED','Cannot restock more than the originally deducted physical stock.',409);
 const remoteOrder=await c.env.DB.prepare('SELECT status FROM online_orders WHERE connection_id=? AND external_order_id=?')
  .bind(conn.id,c.req.param('id')).first<{status:string}>();
 if(remoteOrder&&['processing','completed'].includes(remoteOrder.status)&&body.quantity>row.refundedQuantity)
  fail('RESTOCK_NOT_REFUNDED','A paid order needs Woo refund evidence before a stock restock approval.',409);
 const ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE woo_order_lines SET restock_approved_quantity=?,updated_at=?
   WHERE organization_id=? AND connection_id=? AND remote_order_id=? AND remote_line_id=?`)
  .bind(body.quantity,ts,p.organizationId,conn.id,c.req.param('id'),c.req.param('lineId')),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'woocommerce.restock_approved',c.req.param('id'),
    JSON.stringify({lineId:c.req.param('lineId'),quantity:body.quantity}),ts)
 ]);
 await enqueueWoo(c.env,conn,'order',c.req.param('id'));
 return c.json(asData({queued:true,quantity:body.quantity}));
});
woo.post('/integrations/woocommerce/push-stock',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state!=='active')fail('WOO_PAUSED','Activate integration first.',409);
 const body=parseBody(await jsonBody(c),z.object({limit:z.number().int().min(1).max(100).default(25)}));
 const rows=await c.env.DB.prepare(`SELECT m.id AS mappingId,b.store_id AS storeId,b.quantity,b.version
  FROM woo_mappings m JOIN stock_balances b ON b.organization_id=m.organization_id
  AND b.variant_id=m.local_variant_id
  WHERE m.organization_id=? AND m.connection_id=? AND m.state='approved'
   AND m.remote_stock_mode='variation' AND b.store_id=COALESCE(m.fulfillment_store_id,?)
  LIMIT ?`).bind(p.organizationId,conn.id,conn.storeId,body.limit).all<{
  mappingId:string;storeId:string;quantity:number;version:number
 }>();
 const ts=now();
 for(const row of rows.results)await c.env.DB.prepare(`INSERT INTO woo_outbox
 (id,organization_id,connection_id,mapping_id,store_id,desired_quantity,local_stock_version,
 state,next_attempt_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'pending',?,?,?)
 ON CONFLICT(connection_id,mapping_id,store_id) DO UPDATE SET
 desired_quantity=excluded.desired_quantity,local_stock_version=excluded.local_stock_version,
 state='pending',next_attempt_at=excluded.next_attempt_at,updated_at=excluded.updated_at`)
 .bind(apiId(),p.organizationId,conn.id,row.mappingId,row.storeId,row.quantity,row.version,ts,ts,ts).run();
 return c.json(asData({queued:rows.results.length}),202);
});
woo.get('/integrations/woocommerce/events',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,event_type AS eventType,state,attempts,
  created_at AS createdAt,processed_at AS processedAt,failure
  FROM sync_inbox WHERE connection_id=? ORDER BY created_at DESC LIMIT 50`)
 .bind(conn.id).all();
 return c.json(asData(rows.results));
});
/** Diagnostic rows use fixed table names and tenant-scoped connection IDs. */
woo.get('/integrations/woocommerce/jobs',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,kind,target_id AS targetId,state,attempts,
 next_attempt_at AS nextAttemptAt,lease_until AS leaseUntil,last_error AS lastError,
 created_at AS createdAt,updated_at AS updatedAt
 FROM woo_jobs WHERE organization_id=? AND connection_id=? ORDER BY updated_at DESC LIMIT 100`)
 .bind(p.organizationId,conn.id).all();
 return c.json(asData(rows.results));
});
woo.post('/integrations/woocommerce/jobs/:id/retry',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 if(conn.state!=='active')fail('WOO_PAUSED','Resume integration before retrying a job.',409);
 const result=await c.env.DB.prepare(`UPDATE woo_jobs SET state='pending',next_attempt_at=?,
  last_error=NULL,updated_at=? WHERE id=? AND connection_id=? AND organization_id=? AND state='retry'`)
 .bind(now(),now(),c.req.param('id'),conn.id,p.organizationId).run();
 if(result.meta.changes!==1)fail('NOT_FOUND','Retryable job not found.',404);
 await c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at)
 VALUES(?,?,?,?,?,?)`).bind(apiId(),p.organizationId,p.userId,'woocommerce.job_retried',c.req.param('id'),now()).run();
 return c.json(asData({queued:true}));
});
woo.get('/integrations/woocommerce/inbox',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT i.id,i.event_type AS eventType,i.state,i.attempts,
 i.created_at AS createdAt,i.processed_at AS processedAt,
 i.next_attempt_at AS nextAttemptAt,i.failure
 FROM sync_inbox i JOIN integration_connections c ON c.id=i.connection_id
 WHERE c.id=? AND c.organization_id=? ORDER BY i.created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.get('/integrations/woocommerce/outbox',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,mapping_id AS mappingId,store_id AS storeId,
 desired_quantity AS desiredQuantity,local_stock_version AS localStockVersion,
 last_confirmed_quantity AS lastConfirmedQuantity,state,attempts,
 next_attempt_at AS nextAttemptAt,last_error AS lastError
 FROM woo_outbox WHERE connection_id=? AND organization_id=?
 ORDER BY updated_at DESC LIMIT 100`).bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.get('/integrations/woocommerce/sync-runs',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,kind,cursor,scanned,updated,conflicts,
 started_at AS startedAt,completed_at AS completedAt,error_code AS errorCode
 FROM woo_sync_runs WHERE connection_id=? AND organization_id=?
 ORDER BY started_at DESC LIMIT 100`).bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.get('/integrations/woocommerce/diagnostics',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const lists=await Promise.all(['sync_inbox','woo_jobs','woo_outbox'].map(table=>
  c.env.DB.prepare(`SELECT state,COUNT(*) AS count,MIN(next_attempt_at) AS nextAttemptAt
   FROM ${table} WHERE connection_id=? GROUP BY state`).bind(conn.id).all()));
 return c.json(asData({syncState:conn.state,connectionId:conn.id,
  inbox:lists[0]?.results,jobs:lists[1]?.results,outbox:lists[2]?.results}));
});
woo.get('/integrations/woocommerce/dead-letters',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const rows=await c.env.DB.prepare(`SELECT id,source_kind AS sourceKind,source_id AS sourceId,
  error_code AS errorCode,attempts,created_at AS createdAt,redriven_at AS redrivenAt
  FROM woo_dead_letters WHERE connection_id=? AND organization_id=? ORDER BY created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
woo.post('/integrations/woocommerce/dead-letters/:id/redrive',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await latest(c);
 const row=await c.env.DB.prepare(`SELECT id,source_kind AS sourceKind,source_id AS sourceId
 FROM woo_dead_letters WHERE id=? AND organization_id=? AND connection_id=?`)
 .bind(c.req.param('id'),p.organizationId,conn.id).first<{id:string;sourceKind:string;sourceId:string}>();
 if(!row||!['sync_inbox','woo_jobs','woo_outbox'].includes(row.sourceKind))
  fail('NOT_FOUND','Dead letter not found.',404);
 if(conn.state!=='active')fail('WOO_PAUSED','Resume integration after reviewing the failure.',409);
 const ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE ${row.sourceKind} SET state='pending',attempts=0,
   next_attempt_at=?,lease_token=NULL,lease_until=NULL WHERE id=? AND connection_id=? AND state='dead'`)
  .bind(ts,row.sourceId,conn.id),
  c.env.DB.prepare('UPDATE woo_dead_letters SET redriven_at=?,redriven_by=? WHERE id=?')
  .bind(ts,p.userId,row.id),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'woocommerce.dead_letter_redriven',row.id,ts)
 ]);
 return c.json(asData({queued:true}));
});
woo.post('/integrations/woocommerce/process',async c=>{
 requirePermission(c,'integrations:manage');
 if(c.env.APP_ENV!=='development')fail('FORBIDDEN','Manual job execution is only allowed in disposable local development.',403);
 const body=parseBody(await jsonBody(c),z.object({budget:z.number().int().min(1).max(12).default(6)}));
 return c.json(asData(await processWooDue(c.env,body.budget)));
});

// This is public by design; raw Woo HMAC is the only authentication.
webhook.post('/webhooks/woocommerce/:connectionId',async c=>{
 const connectionId=c.req.param('connectionId');
 if(!id.safeParse(connectionId).success)fail('NOT_FOUND','Unknown webhook connection.',404);
 const row=await c.env.DB.prepare(`SELECT c.config_json AS configJson,s.state
 FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
 WHERE c.id=? AND c.provider='woocommerce' AND c.state='connected'`)
 .bind(connectionId).first<{configJson:string;state:string}>();
 if(!row||row.state==='quarantined')fail('NOT_FOUND','Webhook connection unavailable.',404);
 const topic=(c.req.header('X-WC-Webhook-Topic')||'').slice(0,80);
 if(!/^(product|order)\.(created|updated|deleted)$/.test(topic))
  fail('UNSUPPORTED_WEBHOOK','Unsupported WooCommerce webhook topic.',422);
 const length=Number(c.req.header('content-length')||0);
 if(!Number.isFinite(length)||length>256000)fail('PAYLOAD_TOO_LARGE','Webhook payload exceeds limit.',422);
 const raw=new Uint8Array(await c.req.arrayBuffer());
 if(raw.byteLength>256000)fail('PAYLOAD_TOO_LARGE','Webhook payload exceeds limit.',422);
 const config=JSON.parse(row.configJson) as WooConfig;
 const secret=await decryptWoo(c.env,config.webhookSecret);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const expected=new Uint8Array(await crypto.subtle.sign('HMAC',key,raw));
 let supplied:Uint8Array;
 try{supplied=unb64(c.req.header('X-WC-Webhook-Signature')||'');}catch{supplied=new Uint8Array();}
 let diff=expected.length^supplied.length;
 for(let i=0;i<Math.max(expected.length,supplied.length);i++)diff|=(expected[i]??0)^(supplied[i]??0);
 if(diff!==0)return c.json({error:{code:'INVALID_SIGNATURE',message:'Invalid webhook signature.',details:[]}},401);
 let payload:{id?:unknown};
 const rawText=new TextDecoder().decode(raw);
 try{payload=JSON.parse(rawText) as {id?:unknown};}catch{fail('BAD_JSON','Webhook is not valid JSON.',422);}
 if(typeof payload!.id!=='number'||!Number.isSafeInteger(payload!.id)||payload!.id<=0)
  fail('INVALID_WEBHOOK','Webhook object ID is invalid.',422);
 const digest=await sha256(rawText),delivery=c.req.header('X-WC-Webhook-Delivery-ID')||digest;
 if(delivery.length>180)fail('INVALID_WEBHOOK','Webhook delivery identifier too long.',422);
 const eventId=await sha256(connectionId+':'+topic+':'+delivery);
 try{await c.env.DB.prepare(`INSERT INTO sync_inbox
 (id,connection_id,event_type,payload_json,created_at,payload_hash,next_attempt_at)
 VALUES(?,?,?,?,?,?,?)`).bind(eventId,connectionId,topic,rawText,now(),digest,now()).run();}
 catch(error){
  if(String(error).includes('UNIQUE')||String(error).includes('constraint'))
   return c.json(asData({accepted:true,duplicate:true}),200);
  throw error;
 }
 return c.json(asData({accepted:true,queued:true}),202);
});
export {woo,webhook};

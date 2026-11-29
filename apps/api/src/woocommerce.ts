import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv,ApiContext } from './types';
import { apiId,asData,fail,jsonBody,now,parseBody,principal,requirePermission,sqlError } from './types';
import { sha256 } from './security';

const woo=new Hono<AppEnv>();
const webhook=new Hono<AppEnv>();
const id=z.string().uuid();
const connectSchema=z.object({
 url:z.string().url().max(2048),
 consumerKey:z.string().min(8).max(300),
 consumerSecret:z.string().min(8).max(300),
 fulfillmentStoreId:z.string().uuid().optional()
});
type Encrypted={v:1;iv:string;cipher:string};
type WooConfig={
 url:string;cipher:Encrypted;webhookSecret:Encrypted;
 fieldOwnership:{catalog:'woocommerce';physicalStock:'storefront'};
 fulfillmentStoreId?:string;
};
const b64=(bytes:Uint8Array)=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
const unb64=(text:string)=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
async function cipherKey(c:ApiContext):Promise<CryptoKey>{
 const encoded=c.env.WOO_ENCRYPTION_KEY;
 if(!encoded)return fail('SERVICE_NOT_CONFIGURED','WooCommerce encryption key not configured.',503);
 let bytes:Uint8Array;
 try{bytes=unb64(encoded);}catch{return fail('SERVICE_NOT_CONFIGURED','WooCommerce encryption key must be base64.',503);}
 if(bytes.length!==32)return fail('SERVICE_NOT_CONFIGURED','WooCommerce encryption key must contain 32 bytes.',503);
 return crypto.subtle.importKey('raw',new Uint8Array(bytes),'AES-GCM',false,['encrypt','decrypt']);
}
async function encrypt(c:ApiContext,text:string):Promise<Encrypted>{
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv:new Uint8Array(iv)},await cipherKey(c),new TextEncoder().encode(text));
 return {v:1,iv:b64(iv),cipher:b64(new Uint8Array(bytes))};
}
async function decrypt(c:ApiContext,data:Encrypted):Promise<string>{
 if(data.v!==1)return fail('INVALID_SECRET_VERSION','Unsupported credential encryption version.',503);
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(unb64(data.iv))},await cipherKey(c),new Uint8Array(unb64(data.cipher)));
 return new TextDecoder().decode(bytes);
}
function safeUrl(input:string):URL{
 let url:URL;
 try{url=new URL(input);}catch{return fail('INVALID_SITE_URL','Invalid WooCommerce URL.',422);}
 const hostname=url.hostname.toLowerCase();
 if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443')
  return fail('INVALID_SITE_URL','WooCommerce must use a public HTTPS URL without credentials.',422);
 if(hostname.length>253||hostname==='localhost'||hostname.endsWith('.localhost')||hostname.endsWith('.local')||hostname.endsWith('.internal')
  ||hostname.endsWith('.test')||hostname.endsWith('.example')||hostname.endsWith('.invalid')
  ||!/^[a-z0-9.-]+$/.test(hostname)||!hostname.includes('.')||/^\d+\.\d+\.\d+\.\d+$/.test(hostname)||hostname.includes('..')||hostname.startsWith('-'))
  return fail('INVALID_SITE_URL','Public DNS hostname required; IP and private hostnames are not allowed.',422);
 return new URL(url.origin);
}
async function woofetch(c:ApiContext,url:string,cred:{consumerKey:string;consumerSecret:string},path:string):Promise<Response>{
 const origin=safeUrl(url).origin;
 if(!path.startsWith('/wp-json/wc/v3/'))return fail('INVALID_REMOTE_PATH','Unsupported WooCommerce API route.',422);
 const response=await fetch(origin+path,{
  headers:{Authorization:'Basic '+btoa(cred.consumerKey+':'+cred.consumerSecret),Accept:'application/json'},
  redirect:'error',signal:AbortSignal.timeout(12000)
 });
 return response;
}
async function connection(c:ApiContext){
 const p=principal(c);
 const row=await c.env.DB.prepare("SELECT id,state,config_json AS configJson,created_at AS createdAt FROM integration_connections WHERE organization_id=? AND provider='woocommerce' ORDER BY created_at DESC LIMIT 1")
  .bind(p.organizationId).first<{id:string;state:string;configJson:string;createdAt:number}>();
 if(!row)return fail('NOT_CONNECTED','No WooCommerce connection exists.',404);
 const config=JSON.parse(row.configJson) as WooConfig;
 return {id:row.id,state:row.state,config,createdAt:row.createdAt};
}
woo.post('/integrations/woocommerce/connect',async c=>{
 const p=requirePermission(c,'integrations:manage'),body=parseBody(await jsonBody(c),connectSchema);
 const site=safeUrl(body.url);
 let remote:Response;
 try{remote=await woofetch(c,site.origin,body,'/wp-json/wc/v3/products?per_page=1');}
 catch{return fail('WOO_UNREACHABLE','Could not reach the WooCommerce API securely.',503);}
 if(!remote.ok)return fail('WOO_REJECTED','WooCommerce did not accept the API credentials.',422);
 if(body.fulfillmentStoreId){
  const store=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?')
   .bind(body.fulfillmentStoreId,p.organizationId).first();
  if(!store)fail('NOT_FOUND','Fulfillment store not found in this business.',404);
 }
 const idValue=apiId();
 const secret=b64(crypto.getRandomValues(new Uint8Array(32)));
 const config:WooConfig={
  url:site.origin,cipher:await encrypt(c,JSON.stringify({consumerKey:body.consumerKey,consumerSecret:body.consumerSecret})),
  webhookSecret:await encrypt(c,secret),fieldOwnership:{catalog:'woocommerce',physicalStock:'storefront'},fulfillmentStoreId:body.fulfillmentStoreId
 };
 const created=now();
 try{await c.env.DB.prepare('INSERT INTO integration_connections(id,organization_id,provider,state,config_json,created_at) VALUES(?,?,?,?,?,?)')
  .bind(idValue,p.organizationId,'woocommerce','connected',JSON.stringify(config),created).run();}catch(err){sqlError(err);}
 const publicOrigin=new URL(c.req.url).origin;
 // Webhook creation is manual in this stage. We only return the secret once over authenticated HTTPS.
 return c.json(asData({id:idValue,status:'connected',siteUrl:site.origin,
  webhookEndpoint:publicOrigin+'/api/v1/webhooks/woocommerce/'+idValue,
  webhookSecret:secret,webhookSetupRequired:true,
  fieldOwnership:config.fieldOwnership,fulfillmentStoreId:body.fulfillmentStoreId??null}),201);
});
woo.get('/integrations/woocommerce/status',async c=>{
 requirePermission(c,'integrations:manage');
 const row=await connection(c);
 const events=await c.env.DB.prepare('SELECT COUNT(*) AS pending FROM sync_inbox WHERE connection_id=? AND processed_at IS NULL').bind(row.id).first();
 const last=await c.env.DB.prepare('SELECT MAX(updated_at) AS lastSyncAt FROM external_mappings WHERE connection_id=?').bind(row.id).first();
 return c.json(asData({id:row.id,status:row.state,siteUrl:row.config.url,createdAt:row.createdAt,
  pendingWebhookEvents:Number(events?.pending??0),lastSyncAt:last?.lastSyncAt??null,
  fieldOwnership:row.config.fieldOwnership,fulfillmentStoreId:row.config.fulfillmentStoreId??null}));
});
function decimalMinor(text:string,currency='INR'):number|null{
 let scale=2;
 try{scale=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits;}
 catch{return null;}
 if(!Number.isInteger(scale)||scale<0||scale>3)return null;
 const regex=new RegExp('^\\d+(?:\\.\\d{1,'+scale+'})?$');
 if(scale===0){if(!/^\d+$/.test(text))return null;}
 else if(!regex.test(text))return null;
 const [whole,fraction='']=text.split('.');
 const multiplier=10**scale;
 const val=Number(whole)*multiplier+Number(fraction.padEnd(scale,'0'));
 return Number.isSafeInteger(val)?val:null;
}
type WooProduct={id:number;name:string;sku:string;price:string;type:string;status:string;variations?:number[];};
woo.post('/integrations/woocommerce/sync',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 const cred=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 let remote:Response;
 try{remote=await woofetch(c,conn.config.url,cred,'/wp-json/wc/v3/products?per_page=25&page='+body.page);}
 catch{return fail('WOO_UNREACHABLE','WooCommerce API could not be reached.',503);}
 if(!remote.ok)return fail('WOO_SYNC_FAILED','WooCommerce product import failed.',503);
 const raw:unknown=await remote.json();
 if(!Array.isArray(raw))return fail('WOO_INVALID_RESPONSE','WooCommerce returned an unexpected product list.',503);
 let created=0,updated=0,skipped=0;
 const warnings:string[]=[];
 const currency=(await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>())?.currency??'INR';
 for(const item of raw.slice(0,25) as WooProduct[]){
  if(!Number.isInteger(item.id)||typeof item.name!=='string'||typeof item.price!=='string') {skipped++;continue;}
  if(item.type!=='simple'){
   skipped++;warnings.push('Variable/bundled product '+item.id+' requires variation-specific import.');continue;
  }
  const price=decimalMinor(item.price,currency);
  if(price===null){skipped++;warnings.push('Price missing or unsupported for product '+item.id);continue;}
  const existing=await c.env.DB.prepare("SELECT local_id AS localId FROM external_mappings WHERE connection_id=? AND external_type='product' AND external_id=?")
  .bind(conn.id,String(item.id)).first<{localId:string}>();
  const ts=now(),productId=existing?.localId??apiId(),variantId=apiId(),display=item.name.slice(0,180),sku=(item.sku??'').slice(0,80)||null;
  try{
   if(existing){
    const existingVariant=await c.env.DB.prepare('SELECT id FROM variants WHERE product_id=? AND organization_id=? LIMIT 1').bind(productId,p.organizationId).first<{id:string}>();
    if(!existingVariant){skipped++;continue;}
    await c.env.DB.batch([
     c.env.DB.prepare('UPDATE products SET name=? WHERE id=? AND organization_id=?').bind(display,productId,p.organizationId),
     c.env.DB.prepare('UPDATE variants SET name=?,price_minor=? WHERE id=? AND product_id=? AND organization_id=?')
     .bind(display,price,existingVariant.id,productId,p.organizationId),
     c.env.DB.prepare("UPDATE external_mappings SET updated_at=? WHERE connection_id=? AND external_type='product' AND external_id=?").bind(ts,conn.id,String(item.id))
    ]);updated++;
   }else{
    await c.env.DB.batch([
     c.env.DB.prepare('INSERT INTO products(id,organization_id,name,status,created_at) VALUES(?,?,?,?,?)').bind(productId,p.organizationId,display,item.status==='publish'?'active':'archived',ts),
     c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor,currency,track_stock) VALUES(?,?,?,?,?,?,?,?,?)').bind(variantId,p.organizationId,productId,sku,display,price,0,currency,1),
     c.env.DB.prepare('INSERT INTO external_mappings(id,organization_id,connection_id,external_type,external_id,local_id,updated_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,conn.id,'product',String(item.id),productId,ts)
    ]);created++;
   }
  }catch(err){skipped++;warnings.push('Could not import product '+item.id+' (SKU conflict or invalid data).');}
 }
 const totalPages=Math.min(Number(remote.headers.get('X-WP-TotalPages')??body.page),10000);
 return c.json(asData({created,updated,skipped,page:body.page,nextPage:body.page<totalPages?body.page+1:null,warnings,
   stockPolicy:'Physical store stock is managed only in Storefront; WooCommerce quantities are not written to physical stock.'}));
});
woo.get('/integrations/woocommerce/events',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const rows=await c.env.DB.prepare('SELECT id,event_type AS eventType,created_at AS createdAt,processed_at AS processedAt,failure FROM sync_inbox WHERE connection_id=? ORDER BY created_at DESC LIMIT 50').bind(conn.id).all();
 return c.json(asData(rows.results));
});
function secureCompare(a:string,b:string):boolean{
 let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;
}
webhook.post('/webhooks/woocommerce/:connectionId',async c=>{
 const connectionId=c.req.param('connectionId');
 if(!id.safeParse(connectionId).success)fail('INVALID_WEBHOOK','Invalid webhook connection.',404);
 const row=await c.env.DB.prepare("SELECT config_json AS configJson FROM integration_connections WHERE id=? AND provider='woocommerce' AND state='connected'")
 .bind(connectionId).first<{configJson:string}>();
 if(!row)return fail('NOT_FOUND','Connection not found.',404);
 const config=JSON.parse(row.configJson) as WooConfig;
 const signature=c.req.header('X-WC-Webhook-Signature')??'';
 const type=(c.req.header('X-WC-Webhook-Topic')??'unknown').slice(0,80);
 const len=Number(c.req.header('content-length')??0);
 if(len>256000)fail('PAYLOAD_TOO_LARGE','Webhook body too large.',422);
 const raw=await c.req.text();
 if(raw.length>256000)fail('PAYLOAD_TOO_LARGE','Webhook body too large.',422);
 const secret=await decrypt(c,config.webhookSecret);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw)));
 if(!secureCompare(b64(digest),signature))return c.json({error:{code:'INVALID_SIGNATURE',message:'Webhook signature rejected.',details:[]}},401);
 try{JSON.parse(raw);}catch{return fail('BAD_JSON','Invalid webhook body.',422);}
 const delivery=c.req.header('X-WC-Webhook-Delivery-ID')??await sha256(raw);
 const eventId=await sha256(connectionId+':'+type+':'+delivery);
 try{await c.env.DB.prepare('INSERT INTO sync_inbox(id,connection_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)')
 .bind(eventId,connectionId,type,raw,now()).run();}catch(err){
  if(String(err).toLowerCase().includes('unique'))return c.json(asData({accepted:true,duplicate:true}),200);
  throw err;
 }
 return c.json(asData({accepted:true,queued:true}),202);
});

/**
 * Import WooCommerce orders into a separate, idempotent online order ledger.
 * Opt-in inventory reservation applies only to an explicitly mapped
 * fulfillment store. The online ledger never fabricates a cashier receipt.
 */
type WooOrder={id:number;status:string;total:string;currency:string;date_created_gmt?:string;
 line_items?:Array<{product_id:number;variation_id?:number;quantity:number}>};
woo.post('/integrations/woocommerce/sync-orders',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 const creds=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 let response:Response;
 try{response=await woofetch(c,conn.config.url,creds,'/wp-json/wc/v3/orders?per_page=25&page='+body.page);}
 catch{return fail('WOO_UNREACHABLE','WooCommerce orders endpoint could not be reached.',503);}
 if(!response.ok)fail('WOO_SYNC_FAILED','WooCommerce order import failed.',503);
 const raw:unknown=await response.json();
 if(!Array.isArray(raw))fail('WOO_INVALID_RESPONSE','WooCommerce returned invalid orders.',503);
 const orgCurrency=(await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?')
  .bind(p.organizationId).first<{currency:string}>())?.currency??'INR';
 let imported=0,existing=0,conflicts=0,unmapped=0;
 const warnings:string[]=[];
 for(const item of raw.slice(0,25) as WooOrder[]){
  if(!Number.isInteger(item.id)||!item.status){warnings.push('Skipping invalid remote order.');continue;}
  const old=await c.env.DB.prepare('SELECT id FROM online_orders WHERE connection_id=? AND external_order_id=?')
   .bind(conn.id,String(item.id)).first<{id:string}>();
  if(old){
   await c.env.DB.prepare('UPDATE online_orders SET status=?,updated_at=? WHERE id=? AND organization_id=?')
    .bind(item.status,now(),old.id,p.organizationId).run();existing++;continue;
  }
  const ts=now(),onlineId=apiId(),paid=['processing','completed'].includes(item.status);
  const amount=decimalMinor(item.total??'0',orgCurrency);
  let state:'not_paid'|'not_mapped'|'applied'|'stock_conflict'|'missing_product'='not_paid';
  if(!paid)state='not_paid';
  else if(!conn.config.fulfillmentStoreId)state='not_mapped';
  else state='applied';
  const movement:D1PreparedStatement[]=[];
  if(state==='applied'){
   const units=new Map<string,number>();
   for(const line of item.line_items??[]){
    if(!Number.isInteger(line.quantity)||line.quantity<=0)continue;
    const mapping=await c.env.DB.prepare(`SELECT v.id FROM external_mappings m JOIN variants v ON v.product_id=m.local_id AND v.organization_id=m.organization_id
     WHERE m.connection_id=? AND m.organization_id=? AND m.external_type='product' AND m.external_id=? LIMIT 1`)
     .bind(conn.id,p.organizationId,String(line.product_id)).first<{id:string}>();
    if(!mapping){state='missing_product';break;}
    units.set(mapping.id,(units.get(mapping.id)??0)+line.quantity);
   }
   if(state==='applied'){
    for(const [variantId,quantity] of units){
     movement.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,conn.config.fulfillmentStoreId,variantId,-quantity,'woocommerce_order',onlineId,ts));
    }
   }
  }
  const insert=(stockState:string)=>c.env.DB.prepare(`INSERT INTO online_orders
   (id,organization_id,connection_id,external_order_id,fulfillment_store_id,status,currency,total_minor,stock_state,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(onlineId,p.organizationId,conn.id,String(item.id),
   conn.config.fulfillmentStoreId??null,item.status,item.currency??orgCurrency,amount??0,stockState,ts,ts);
  if(state==='applied'){
   try{await c.env.DB.batch([insert(state),...movement]);imported++;}
   catch(error){
    // Never silently oversell; retain the online order as a reconciliation exception.
    await c.env.DB.prepare(`INSERT INTO online_orders(id,organization_id,connection_id,external_order_id,fulfillment_store_id,
     status,currency,total_minor,stock_state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(onlineId,p.organizationId,conn.id,String(item.id),conn.config.fulfillmentStoreId??null,
      item.status,item.currency??orgCurrency,amount??0,'stock_conflict',ts,ts).run();
    conflicts++;warnings.push('Online order '+item.id+' requires manual stock reconciliation.');
   }
  }else{
   try{await insert(state).run();imported++;}catch(error){sqlError(error);}
   if(state==='missing_product'){unmapped++;warnings.push('Online order '+item.id+' contains unimported product(s).');}
  }
 }
 const pages=Math.min(Number(response.headers.get('X-WP-TotalPages')??body.page),10000);
 return c.json(asData({page:body.page,nextPage:body.page<pages?body.page+1:null,imported,existing,conflicts,unmapped,warnings}));
});
woo.get('/integrations/woocommerce/orders',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const rows=await c.env.DB.prepare(`SELECT id,external_order_id AS externalOrderId,fulfillment_store_id AS fulfillmentStoreId,
 status,currency,total_minor AS totalMinor,stock_state AS stockState,created_at AS createdAt,updated_at AS updatedAt
 FROM online_orders WHERE connection_id=? AND organization_id=? ORDER BY created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
/** Explicit operator-driven stock push, never run as a side effect of a webhook. */
woo.post('/integrations/woocommerce/push-stock',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 if(!conn.config.fulfillmentStoreId)fail('FULFILLMENT_STORE_REQUIRED','Configure a physical inventory location before stock synchronization.',422);
 const body=parseBody(await jsonBody(c),z.object({limit:z.number().int().min(1).max(25).default(10)}));
 const creds=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 const rows=await c.env.DB.prepare(`SELECT m.external_id AS externalId,COALESCE(b.quantity,0) AS quantity
 FROM external_mappings m JOIN variants v ON v.product_id=m.local_id AND v.organization_id=m.organization_id
 LEFT JOIN stock_balances b ON b.variant_id=v.id AND b.organization_id=m.organization_id AND b.store_id=?
 WHERE m.connection_id=? AND m.organization_id=? AND m.external_type='product'
 ORDER BY m.updated_at LIMIT ?`)
 .bind(conn.config.fulfillmentStoreId,conn.id,p.organizationId,body.limit).all();
 let pushed=0;const failures:string[]=[];
 for(const row of rows.results){
  const path='/wp-json/wc/v3/products/'+encodeURIComponent(String(row.externalId));
  try{
   const remote=await fetch(safeUrl(conn.config.url).origin+path,{
    method:'PUT',headers:{Authorization:'Basic '+btoa(creds.consumerKey+':'+creds.consumerSecret),
     'Content-Type':'application/json',Accept:'application/json'},
    redirect:'error',signal:AbortSignal.timeout(12000),
    body:JSON.stringify({manage_stock:true,stock_quantity:Math.max(0,Number(row.quantity))})
   });
   if(!remote.ok)throw Error('Remote update failed');
   pushed++;
   await c.env.DB.prepare(`UPDATE external_mappings SET updated_at=? WHERE connection_id=? AND external_type='product' AND external_id=?`)
    .bind(now(),conn.id,row.externalId).run();
  }catch{failures.push(String(row.externalId));}
 }
 return c.json(asData({attempted:rows.results.length,pushed,failed:failures,sourceOfTruth:'storefront'}));
});

export {woo,webhook};
);
 if(scale===0){if(!/^\d+$/.test(text))return null;}
 else if(!matcher.test(text))return null;
 const [whole,fraction='']=text.split('.');
 const multiplier=10**scale;
 const val=Number(whole)*multiplier+Number(fraction.padEnd(scale,'0'));
 return Number.isSafeInteger(val)?val:null;
}
type WooProduct={id:number;name:string;sku:string;price:string;type:string;status:string;variations?:number[];};
woo.post('/integrations/woocommerce/sync',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 const cred=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 let remote:Response;
 try{remote=await woofetch(c,conn.config.url,cred,'/wp-json/wc/v3/products?per_page=25&page='+body.page);}
 catch{return fail('WOO_UNREACHABLE','WooCommerce API could not be reached.',503);}
 if(!remote.ok)return fail('WOO_SYNC_FAILED','WooCommerce product import failed.',503);
 const raw:unknown=await remote.json();
 if(!Array.isArray(raw))return fail('WOO_INVALID_RESPONSE','WooCommerce returned an unexpected product list.',503);
 let created=0,updated=0,skipped=0;
 const warnings:string[]=[];
 const currency=(await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>())?.currency??'INR';
 for(const item of raw.slice(0,25) as WooProduct[]){
  if(!Number.isInteger(item.id)||typeof item.name!=='string'||typeof item.price!=='string') {skipped++;continue;}
  if(item.type!=='simple'){
   skipped++;warnings.push('Variable/bundled product '+item.id+' requires variation-specific import.');continue;
  }
  const price=decimalMinor(item.price);
  if(price===null){skipped++;warnings.push('Price missing or unsupported for product '+item.id);continue;}
  const existing=await c.env.DB.prepare("SELECT local_id AS localId FROM external_mappings WHERE connection_id=? AND external_type='product' AND external_id=?")
  .bind(conn.id,String(item.id)).first<{localId:string}>();
  const ts=now(),productId=existing?.localId??apiId(),variantId=apiId(),display=item.name.slice(0,180),sku=(item.sku??'').slice(0,80)||null;
  try{
   if(existing){
    const existingVariant=await c.env.DB.prepare('SELECT id FROM variants WHERE product_id=? AND organization_id=? LIMIT 1').bind(productId,p.organizationId).first<{id:string}>();
    if(!existingVariant){skipped++;continue;}
    await c.env.DB.batch([
     c.env.DB.prepare('UPDATE products SET name=? WHERE id=? AND organization_id=?').bind(display,productId,p.organizationId),
     c.env.DB.prepare('UPDATE variants SET name=?,price_minor=? WHERE id=? AND product_id=? AND organization_id=?')
     .bind(display,price,existingVariant.id,productId,p.organizationId),
     c.env.DB.prepare("UPDATE external_mappings SET updated_at=? WHERE connection_id=? AND external_type='product' AND external_id=?").bind(ts,conn.id,String(item.id))
    ]);updated++;
   }else{
    await c.env.DB.batch([
     c.env.DB.prepare('INSERT INTO products(id,organization_id,name,status,created_at) VALUES(?,?,?,?,?)').bind(productId,p.organizationId,display,item.status==='publish'?'active':'archived',ts),
     c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor,currency,track_stock) VALUES(?,?,?,?,?,?,?,?,?)').bind(variantId,p.organizationId,productId,sku,display,price,0,currency,1),
     c.env.DB.prepare('INSERT INTO external_mappings(id,organization_id,connection_id,external_type,external_id,local_id,updated_at) VALUES(?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,conn.id,'product',String(item.id),productId,ts)
    ]);created++;
   }
  }catch(err){skipped++;warnings.push('Could not import product '+item.id+' (SKU conflict or invalid data).');}
 }
 const totalPages=Math.min(Number(remote.headers.get('X-WP-TotalPages')??body.page),10000);
 return c.json(asData({created,updated,skipped,page:body.page,nextPage:body.page<totalPages?body.page+1:null,warnings,
   stockPolicy:'Physical store stock is managed only in Storefront; WooCommerce quantities are not written to physical stock.'}));
});
woo.get('/integrations/woocommerce/events',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const rows=await c.env.DB.prepare('SELECT id,event_type AS eventType,created_at AS createdAt,processed_at AS processedAt,failure FROM sync_inbox WHERE connection_id=? ORDER BY created_at DESC LIMIT 50').bind(conn.id).all();
 return c.json(asData(rows.results));
});
function secureCompare(a:string,b:string):boolean{
 let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;
}
webhook.post('/webhooks/woocommerce/:connectionId',async c=>{
 const connectionId=c.req.param('connectionId');
 if(!id.safeParse(connectionId).success)fail('INVALID_WEBHOOK','Invalid webhook connection.',404);
 const row=await c.env.DB.prepare("SELECT config_json AS configJson FROM integration_connections WHERE id=? AND provider='woocommerce' AND state='connected'")
 .bind(connectionId).first<{configJson:string}>();
 if(!row)return fail('NOT_FOUND','Connection not found.',404);
 const config=JSON.parse(row.configJson) as WooConfig;
 const signature=c.req.header('X-WC-Webhook-Signature')??'';
 const type=(c.req.header('X-WC-Webhook-Topic')??'unknown').slice(0,80);
 const len=Number(c.req.header('content-length')??0);
 if(len>256000)fail('PAYLOAD_TOO_LARGE','Webhook body too large.',422);
 const raw=await c.req.text();
 if(raw.length>256000)fail('PAYLOAD_TOO_LARGE','Webhook body too large.',422);
 const secret=await decrypt(c,config.webhookSecret);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw)));
 if(!secureCompare(b64(digest),signature))return c.json({error:{code:'INVALID_SIGNATURE',message:'Webhook signature rejected.',details:[]}},401);
 try{JSON.parse(raw);}catch{return fail('BAD_JSON','Invalid webhook body.',422);}
 const delivery=c.req.header('X-WC-Webhook-Delivery-ID')??await sha256(raw);
 const eventId=await sha256(connectionId+':'+type+':'+delivery);
 try{await c.env.DB.prepare('INSERT INTO sync_inbox(id,connection_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)')
 .bind(eventId,connectionId,type,raw,now()).run();}catch(err){
  if(String(err).toLowerCase().includes('unique'))return c.json(asData({accepted:true,duplicate:true}),200);
  throw err;
 }
 return c.json(asData({accepted:true,queued:true}),202);
});

/**
 * Import WooCommerce orders into a separate, idempotent online order ledger.
 * Opt-in inventory reservation applies only to an explicitly mapped
 * fulfillment store. The online ledger never fabricates a cashier receipt.
 */
type WooOrder={id:number;status:string;total:string;currency:string;date_created_gmt?:string;
 line_items?:Array<{product_id:number;variation_id?:number;quantity:number}>};
woo.post('/integrations/woocommerce/sync-orders',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const body=parseBody(await jsonBody(c),z.object({page:z.number().int().min(1).max(10000).default(1)}));
 const creds=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 let response:Response;
 try{response=await woofetch(c,conn.config.url,creds,'/wp-json/wc/v3/orders?per_page=25&page='+body.page);}
 catch{return fail('WOO_UNREACHABLE','WooCommerce orders endpoint could not be reached.',503);}
 if(!response.ok)fail('WOO_SYNC_FAILED','WooCommerce order import failed.',503);
 const raw:unknown=await response.json();
 if(!Array.isArray(raw))fail('WOO_INVALID_RESPONSE','WooCommerce returned invalid orders.',503);
 const orgCurrency=(await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?')
  .bind(p.organizationId).first<{currency:string}>())?.currency??'INR';
 let imported=0,existing=0,conflicts=0,unmapped=0;
 const warnings:string[]=[];
 for(const item of raw.slice(0,25) as WooOrder[]){
  if(!Number.isInteger(item.id)||!item.status){warnings.push('Skipping invalid remote order.');continue;}
  const old=await c.env.DB.prepare('SELECT id FROM online_orders WHERE connection_id=? AND external_order_id=?')
   .bind(conn.id,String(item.id)).first<{id:string}>();
  if(old){
   await c.env.DB.prepare('UPDATE online_orders SET status=?,updated_at=? WHERE id=? AND organization_id=?')
    .bind(item.status,now(),old.id,p.organizationId).run();existing++;continue;
  }
  const ts=now(),onlineId=apiId(),paid=['processing','completed'].includes(item.status);
  const amount=decimalMinor(item.total??'0',orgCurrency);
  let state:'not_paid'|'not_mapped'|'applied'|'stock_conflict'|'missing_product'='not_paid';
  if(!paid)state='not_paid';
  else if(!conn.config.fulfillmentStoreId)state='not_mapped';
  else state='applied';
  const movement:D1PreparedStatement[]=[];
  if(state==='applied'){
   const units=new Map<string,number>();
   for(const line of item.line_items??[]){
    if(!Number.isInteger(line.quantity)||line.quantity<=0)continue;
    const mapping=await c.env.DB.prepare(`SELECT v.id FROM external_mappings m JOIN variants v ON v.product_id=m.local_id AND v.organization_id=m.organization_id
     WHERE m.connection_id=? AND m.organization_id=? AND m.external_type='product' AND m.external_id=? LIMIT 1`)
     .bind(conn.id,p.organizationId,String(line.product_id)).first<{id:string}>();
    if(!mapping){state='missing_product';break;}
    units.set(mapping.id,(units.get(mapping.id)??0)+line.quantity);
   }
   if(state==='applied'){
    for(const [variantId,quantity] of units){
     movement.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,conn.config.fulfillmentStoreId,variantId,-quantity,'woocommerce_order',onlineId,ts));
    }
   }
  }
  const insert=(stockState:string)=>c.env.DB.prepare(`INSERT INTO online_orders
   (id,organization_id,connection_id,external_order_id,fulfillment_store_id,status,currency,total_minor,stock_state,created_at,updated_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(onlineId,p.organizationId,conn.id,String(item.id),
   conn.config.fulfillmentStoreId??null,item.status,item.currency??orgCurrency,amount??0,stockState,ts,ts);
  if(state==='applied'){
   try{await c.env.DB.batch([insert(state),...movement]);imported++;}
   catch(error){
    // Never silently oversell; retain the online order as a reconciliation exception.
    await c.env.DB.prepare(`INSERT INTO online_orders(id,organization_id,connection_id,external_order_id,fulfillment_store_id,
     status,currency,total_minor,stock_state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(onlineId,p.organizationId,conn.id,String(item.id),conn.config.fulfillmentStoreId??null,
      item.status,item.currency??orgCurrency,amount??0,'stock_conflict',ts,ts).run();
    conflicts++;warnings.push('Online order '+item.id+' requires manual stock reconciliation.');
   }
  }else{
   try{await insert(state).run();imported++;}catch(error){sqlError(error);}
   if(state==='missing_product'){unmapped++;warnings.push('Online order '+item.id+' contains unimported product(s).');}
  }
 }
 const pages=Math.min(Number(response.headers.get('X-WP-TotalPages')??body.page),10000);
 return c.json(asData({page:body.page,nextPage:body.page<pages?body.page+1:null,imported,existing,conflicts,unmapped,warnings}));
});
woo.get('/integrations/woocommerce/orders',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 const rows=await c.env.DB.prepare(`SELECT id,external_order_id AS externalOrderId,fulfillment_store_id AS fulfillmentStoreId,
 status,currency,total_minor AS totalMinor,stock_state AS stockState,created_at AS createdAt,updated_at AS updatedAt
 FROM online_orders WHERE connection_id=? AND organization_id=? ORDER BY created_at DESC LIMIT 100`)
 .bind(conn.id,p.organizationId).all();
 return c.json(asData(rows.results));
});
/** Explicit operator-driven stock push, never run as a side effect of a webhook. */
woo.post('/integrations/woocommerce/push-stock',async c=>{
 const p=requirePermission(c,'integrations:manage'),conn=await connection(c);
 if(!conn.config.fulfillmentStoreId)fail('FULFILLMENT_STORE_REQUIRED','Configure a physical inventory location before stock synchronization.',422);
 const body=parseBody(await jsonBody(c),z.object({limit:z.number().int().min(1).max(25).default(10)}));
 const creds=JSON.parse(await decrypt(c,conn.config.cipher)) as {consumerKey:string;consumerSecret:string};
 const rows=await c.env.DB.prepare(`SELECT m.external_id AS externalId,COALESCE(b.quantity,0) AS quantity
 FROM external_mappings m JOIN variants v ON v.product_id=m.local_id AND v.organization_id=m.organization_id
 LEFT JOIN stock_balances b ON b.variant_id=v.id AND b.organization_id=m.organization_id AND b.store_id=?
 WHERE m.connection_id=? AND m.organization_id=? AND m.external_type='product'
 ORDER BY m.updated_at LIMIT ?`)
 .bind(conn.config.fulfillmentStoreId,conn.id,p.organizationId,body.limit).all();
 let pushed=0;const failures:string[]=[];
 for(const row of rows.results){
  const path='/wp-json/wc/v3/products/'+encodeURIComponent(String(row.externalId));
  try{
   const remote=await fetch(safeUrl(conn.config.url).origin+path,{
    method:'PUT',headers:{Authorization:'Basic '+btoa(creds.consumerKey+':'+creds.consumerSecret),
     'Content-Type':'application/json',Accept:'application/json'},
    redirect:'error',signal:AbortSignal.timeout(12000),
    body:JSON.stringify({manage_stock:true,stock_quantity:Math.max(0,Number(row.quantity))})
   });
   if(!remote.ok)throw Error('Remote update failed');
   pushed++;
   await c.env.DB.prepare(`UPDATE external_mappings SET updated_at=? WHERE connection_id=? AND external_type='product' AND external_id=?`)
    .bind(now(),conn.id,row.externalId).run();
  }catch{failures.push(String(row.externalId));}
 }
 return c.json(asData({attempted:rows.results.length,pushed,failed:failures,sourceOfTruth:'storefront'}));
});

export {woo,webhook};

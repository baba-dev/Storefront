import { Hono } from 'hono';
import { z } from 'zod';
import { productInputSchema } from '@storefront/contracts';
import { sha256 } from './security';
import type { AppEnv, ApiContext } from './types';
import { asData,apiId,now,fail,jsonBody,pageLimit,parseBody,principal,requirePermission,sqlError } from './types';

const catalog=new Hono<AppEnv>();
const id=z.string().uuid();
const categoryInput=z.object({name:z.string().trim().min(1).max(100)});
const variantInput=z.object({
 productId:id, name:z.string().trim().min(1).max(180),
 sku:z.string().trim().max(80).nullish(),barcode:z.string().trim().max(80).nullish(),
 priceMinor:z.number().int().nonnegative().safe(),costMinor:z.number().int().nonnegative().safe().default(0),taxRateBps:z.number().int().min(0).max(10000).default(0),
 taxMode:z.enum(['exclusive','inclusive']).default('exclusive'),trackStock:z.boolean().default(true)
});
// Patch inputs MUST not inherit .default() from create schema: otherwise a metadata
// rename silently resets tax/stock settings and trips price-only authorization.
const variantPatch=variantInput.omit({productId:true}).partial().extend({
 costMinor:z.number().int().nonnegative().safe().optional(),
 taxRateBps:z.number().int().min(0).max(10000).optional(),
 taxMode:z.enum(['exclusive','inclusive']).optional(),
 trackStock:z.boolean().optional()
});
const productPatch=z.object({name:z.string().trim().min(1).max(180).optional(),status:z.enum(['active','archived']).optional(),categoryId:id.nullish(),imageAssetId:id.nullish()});
async function belongsToStore(c:ApiContext,storeId:string):Promise<void>{
 const p=principal(c);
 const row=await c.env.DB.prepare('SELECT 1 AS ok FROM stores WHERE id=? AND organization_id=?').bind(storeId,p.organizationId).first();
 if(!row)fail('NOT_FOUND','Store not found.',404);
}
async function belongsToProduct(c:ApiContext,productId:string):Promise<void>{
 const p=principal(c);
 const row=await c.env.DB.prepare('SELECT 1 AS ok FROM products WHERE id=? AND organization_id=?').bind(productId,p.organizationId).first();
 if(!row)fail('NOT_FOUND','Product not found.',404);
}
catalog.get('/categories',async c=>{
 const p=requirePermission(c,'catalog:read');const r=await c.env.DB.prepare('SELECT id,name FROM categories WHERE organization_id=? ORDER BY name').bind(p.organizationId).all();
 return c.json(asData(r.results));
});
catalog.post('/categories',async c=>{
 const p=requirePermission(c,'catalog:write'),body=parseBody(await jsonBody(c),categoryInput),id=apiId();
 await c.env.DB.prepare('INSERT INTO categories(id,organization_id,name) VALUES(?,?,?)').bind(id,p.organizationId,body.name).run();
 return c.json(asData({id,...body}),201);
});
catalog.get('/products',async c=>{
 const p=requirePermission(c,'catalog:read');const search=(c.req.query('search')??'').slice(0,120).trim();
 const categoryId=c.req.query('categoryId')??'',cursor=c.req.query('cursor')??'',limit=pageLimit(c.req.query('limit'));
 const pattern='%'+search.replaceAll('%','\\%').replaceAll('_','\\_')+'%';
 const rows=await c.env.DB.prepare(`SELECT p.id,p.name,p.status,p.category_id AS categoryId,p.image_asset_id AS imageAssetId,p.created_at AS createdAt,
 v.id AS variantId,v.name AS variantName,v.sku,v.barcode,v.price_minor AS priceMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,
 (SELECT COALESCE(SUM(sb.quantity),0) FROM stock_balances sb WHERE sb.organization_id=p.organization_id AND sb.variant_id=v.id) AS stock
 FROM products p LEFT JOIN variants v ON v.id=(
  SELECT vv.id FROM variants vv WHERE vv.product_id=p.id AND vv.organization_id=p.organization_id ORDER BY vv.id LIMIT 1
 ) WHERE p.organization_id=? AND p.id>? AND (?='' OR p.category_id=?)
 AND (?='' OR p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')
 ORDER BY p.id LIMIT ?`).bind(p.organizationId,cursor,categoryId,categoryId,search,pattern,pattern,limit+1).all();
 const results=rows.results as Record<string,unknown>[];
 return c.json({data:results.slice(0,limit),page:{cursor:results.length>limit?String(results[limit-1]?.id):null}});
});
catalog.post('/products',async c=>{
 const p=requirePermission(c,'catalog:price'),body=parseBody(await jsonBody(c),productInputSchema.extend({categoryId:id.nullish(),variantName:z.string().max(180).optional(),barcode:z.string().max(80).optional()}));
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>();
 if(body.currency!==org?.currency)fail('CURRENCY_MISMATCH','Product currency must match organization currency.',422);
 if(body.categoryId){
  const cat=await c.env.DB.prepare('SELECT 1 FROM categories WHERE id=? AND organization_id=?').bind(body.categoryId,p.organizationId).first();
  if(!cat)fail('NOT_FOUND','Category not found.',404);
 }
 const quota=await c.env.DB.prepare('SELECT max_products AS maxProducts FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{maxProducts:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM products WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)>=(quota?.maxProducts??500))fail('PLAN_LIMIT','Product limit reached for this plan.',403);
 const productId=apiId(),variantId=apiId(),ts=now();
 try{
 await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO products(id,organization_id,category_id,name,status,created_at) VALUES(?,?,?,?,?,?)')
  .bind(productId,p.organizationId,body.categoryId??null,body.name,'active',ts),
  c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(variantId,p.organizationId,productId,body.sku??null,body.barcode??null,body.variantName??body.name,body.priceMinor,0,body.currency,1,body.taxable?body.taxRateBps:0,body.taxMode),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'product.created',productId,ts)
 ]);
 }catch(err){sqlError(err);}
 return c.json(asData({id:productId,variantId,name:body.name,sku:body.sku,priceMinor:body.priceMinor,currency:body.currency}),201);
});
catalog.get('/products/:id',async c=>{
 const p=requirePermission(c,'catalog:read');const item=await c.env.DB.prepare('SELECT id,name,status,category_id AS categoryId,image_asset_id AS imageAssetId,created_at AS createdAt FROM products WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first();
 if(!item)fail('NOT_FOUND','Product not found.',404);
 const variants=await c.env.DB.prepare('SELECT id,name,sku,barcode,price_minor AS priceMinor,cost_minor AS costMinor,tax_rate_bps AS taxRateBps,tax_mode AS taxMode,currency,track_stock AS trackStock FROM variants WHERE product_id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).all();
 return c.json(asData({...item,variants:p.role==='cashier'?variants.results.map(({costMinor,...row})=>row):variants.results}));
});
catalog.patch('/products/:id',async c=>{
 const p=requirePermission(c,'catalog:write'),body=parseBody(await jsonBody(c),productPatch);
 const row=await c.env.DB.prepare('SELECT id,name,status,category_id AS categoryId,image_asset_id AS imageAssetId FROM products WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<{id:string;name:string;status:string;categoryId:string|null;imageAssetId:string|null}>();
 if(!row)fail('NOT_FOUND','Product not found.',404);
 if(body.categoryId){
  const cat=await c.env.DB.prepare('SELECT 1 FROM categories WHERE id=? AND organization_id=?').bind(body.categoryId,p.organizationId).first();
  if(!cat)fail('NOT_FOUND','Category not found.',404);
 }
 if(body.imageAssetId){
  const asset=await c.env.DB.prepare('SELECT 1 FROM media_assets WHERE id=? AND organization_id=?').bind(body.imageAssetId,p.organizationId).first();
  if(!asset)fail('NOT_FOUND','Media asset not found.',404);
 }
 const next={name:body.name??row.name,status:body.status??row.status,
  categoryId:body.categoryId===undefined?row.categoryId:body.categoryId,
  imageAssetId:body.imageAssetId===undefined?row.imageAssetId:body.imageAssetId};
 await c.env.DB.prepare('UPDATE products SET name=?,status=?,category_id=?,image_asset_id=? WHERE id=? AND organization_id=?').bind(next.name,next.status,next.categoryId,next.imageAssetId,row.id,p.organizationId).run();
 return c.json(asData({id:row.id,...next}));
});
catalog.get('/variants',async c=>{
 const p=requirePermission(c,'catalog:read'),search=(c.req.query('sku')??c.req.query('barcode')??'').slice(0,80);
 const productId=c.req.query('productId')??'',cursor=c.req.query('cursor')??'',limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT v.id,v.name,v.product_id AS productId,v.sku,v.barcode,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock
 FROM variants v WHERE v.organization_id=? AND (?='' OR v.product_id=?)
 AND (?='' OR v.sku=? OR v.barcode=?) AND v.id>? ORDER BY v.id LIMIT ?`)
 .bind(p.organizationId,productId,productId,search,search,search,cursor,limit+1).all();
 const data=rows.results as Record<string,unknown>[];
 return c.json({data:p.role==='cashier'?data.slice(0,limit).map(({costMinor,...row})=>row):data.slice(0,limit),page:{cursor:data.length>limit?String(data[limit-1]?.id):null}});
});
catalog.post('/variants',async c=>{
 const p=requirePermission(c,'catalog:price'),body=parseBody(await jsonBody(c),variantInput);
 await belongsToProduct(c,body.productId);
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>();
 const variantId=apiId();
 try{await c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
 .bind(variantId,p.organizationId,body.productId,body.sku??null,body.barcode??null,body.name,body.priceMinor,body.costMinor,org?.currency??'INR',body.trackStock?1:0,body.taxRateBps,body.taxMode).run();}catch(err){sqlError(err);}
 return c.json(asData({id:variantId,...body,currency:org?.currency}),201);
});
catalog.patch('/variants/:id',async c=>{
 const p=requirePermission(c,'catalog:write'),body=parseBody(await jsonBody(c),variantPatch);
 if(body.priceMinor!==undefined||body.costMinor!==undefined||body.taxRateBps!==undefined||body.taxMode!==undefined)
  requirePermission(c,'catalog:price');
 const row=await c.env.DB.prepare('SELECT * FROM variants WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!row)fail('NOT_FOUND','Variant not found.',404);
 try{await c.env.DB.prepare('UPDATE variants SET name=?,sku=?,barcode=?,price_minor=?,cost_minor=?,track_stock=?,tax_rate_bps=?,tax_mode=? WHERE id=? AND organization_id=?')
 .bind(body.name??row.name,body.sku===undefined?row.sku:body.sku,body.barcode===undefined?row.barcode:body.barcode,body.priceMinor??row.price_minor,body.costMinor??row.cost_minor,body.trackStock===undefined?row.track_stock:(body.trackStock?1:0),body.taxRateBps??row.tax_rate_bps,body.taxMode??row.tax_mode,c.req.param('id'),p.organizationId).run();}catch(err){sqlError(err);}
 return c.json(asData({id:c.req.param('id'),updated:true}));
});
catalog.get('/inventory',async c=>{
 const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'';
 if(storeId)await belongsToStore(c,storeId);
 const cursor=c.req.query('cursor')??'',limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT b.store_id AS storeId,b.variant_id AS variantId,b.quantity,b.version,v.name,v.sku,v.barcode,
 v.price_minor AS priceMinor FROM stock_balances b JOIN variants v ON v.id=b.variant_id
 WHERE b.organization_id=? AND (?='' OR b.store_id=?) AND b.variant_id>? ORDER BY b.variant_id LIMIT ?`)
 .bind(p.organizationId,storeId,storeId,cursor,limit+1).all();
 const data=rows.results as Record<string,unknown>[];
 return c.json({data:data.slice(0,limit),page:{cursor:data.length>limit?String(data[limit-1]?.variantId):null}});
});
catalog.get('/inventory/movements',async c=>{
 const p=requirePermission(c,'inventory:read'),limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT id,store_id AS storeId,variant_id AS variantId,delta,reason,reference_id AS referenceId,created_at AS createdAt
 FROM stock_movements WHERE organization_id=? ORDER BY created_at DESC LIMIT ?`).bind(p.organizationId,limit).all();
 return c.json(asData(rows.results));
});
catalog.post('/inventory/adjustments',async c=>{
 const p=requirePermission(c,'inventory:write');
 const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,delta:z.number().int().safe(),reason:z.string().trim().min(3).max(200)}));
 if(body.delta===0)fail('VALIDATION_ERROR','Adjustment cannot be zero.',422);
 await belongsToStore(c,body.storeId);
 const variant=await c.env.DB.prepare('SELECT 1 FROM variants WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId).first();
 if(!variant)fail('NOT_FOUND','Variant not found.',404);
 const movement=apiId(),ts=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES(?,?,?,?,?,?,?)').bind(movement,p.organizationId,body.storeId,body.variantId,body.delta,body.reason,ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'inventory.adjusted',body.variantId,JSON.stringify(body),ts)
 ]);}catch(err){sqlError(err);}
 const balance=await c.env.DB.prepare('SELECT quantity,version FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id=?').bind(p.organizationId,body.storeId,body.variantId).first();
 return c.json(asData({id:movement,...body,balance}),201);
});
const customerInput=z.object({name:z.string().trim().min(1).max(180),email:z.string().email().max(254).nullish(),phone:z.string().max(40).nullish(),notes:z.string().max(1000).nullish()});
catalog.get('/customers',async c=>{
 const p=requirePermission(c,'sales:create'),query=(c.req.query('search')??'').trim().slice(0,100),limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT id,name,email,phone,notes,created_at AS createdAt FROM customers
 WHERE organization_id=? AND (?='' OR name LIKE ? OR email LIKE ? OR phone LIKE ?) ORDER BY created_at DESC LIMIT ?`)
 .bind(p.organizationId,query,'%'+query+'%','%'+query+'%','%'+query+'%',limit).all();
 return c.json(asData(rows.results));
});
catalog.post('/customers',async c=>{
 const p=requirePermission(c,'sales:create'),body=parseBody(await jsonBody(c),customerInput),id=apiId();
 await c.env.DB.prepare('INSERT INTO customers(id,organization_id,name,email,phone,notes,created_at) VALUES(?,?,?,?,?,?,?)').bind(id,p.organizationId,body.name,body.email??null,body.phone??null,body.notes??null,now()).run();
 return c.json(asData({id,...body}),201);
});
catalog.get('/customers/:id',async c=>{
 const p=requirePermission(c,'sales:create');const row=await c.env.DB.prepare('SELECT id,name,email,phone,notes FROM customers WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first();
 if(!row)fail('NOT_FOUND','Customer not found.',404);
 return c.json(asData(row));
});
catalog.patch('/customers/:id',async c=>{
 const p=requirePermission(c,'sales:read'),body=parseBody(await jsonBody(c),customerInput.partial());
 const row=await c.env.DB.prepare('SELECT id,name,email,phone,notes FROM customers WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!row)fail('NOT_FOUND','Customer not found.',404);
 const next={name:body.name??row.name,email:body.email===undefined?row.email:body.email,phone:body.phone===undefined?row.phone:body.phone,notes:body.notes===undefined?row.notes:body.notes};
 await c.env.DB.prepare('UPDATE customers SET name=?,email=?,phone=?,notes=? WHERE id=? AND organization_id=?')
 .bind(next.name,next.email,next.phone,next.notes,c.req.param('id'),p.organizationId).run();
 return c.json(asData({id:c.req.param('id'),...next}));
});

catalog.get('/inventory/transfers',async c=>{
 const p=requirePermission(c,'inventory:read');
 const rows=await c.env.DB.prepare(`SELECT id,from_store_id AS fromStoreId,to_store_id AS toStoreId,variant_id AS variantId,
 quantity,status,created_at AS createdAt,received_at AS receivedAt
 FROM transfers WHERE organization_id=? ORDER BY created_at DESC LIMIT 100`).bind(p.organizationId).all();
 return c.json(asData(rows.results));
});
catalog.post('/inventory/transfers',async c=>{
 const p=requirePermission(c,'inventory:write');
 const body=parseBody(await jsonBody(c),z.object({
  idempotencyKey:id,fromStoreId:id,toStoreId:id,variantId:id,quantity:z.number().int().positive().max(1000000)
 }));
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Transfer requires matching Idempotency-Key header and body.',422);
 const hash=await sha256(JSON.stringify(body));
 const loadPrior=()=>c.env.DB.prepare(
  'SELECT request_hash AS hash,response_json AS response FROM transfer_request_keys WHERE organization_id=? AND key=?'
 ).bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
 const prior=await loadPrior();
 if(prior){
  if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Transfer reference was used for another request.',409);
  return c.json(JSON.parse(prior.response));
 }
 if(body.fromStoreId===body.toStoreId)fail('INVALID_TRANSFER','Source and destination must differ.',422);
 await belongsToStore(c,body.fromStoreId);await belongsToStore(c,body.toStoreId);
 const variant=await c.env.DB.prepare('SELECT 1 FROM variants WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId).first();
 if(!variant)fail('NOT_FOUND','Variant not found.',404);
 const transferId=apiId(),ts=now(),response=asData({id:transferId,
  fromStoreId:body.fromStoreId,toStoreId:body.toStoreId,
  variantId:body.variantId,quantity:body.quantity,status:'sent'});
 try{await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO transfers(id,organization_id,from_store_id,to_store_id,variant_id,quantity,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .bind(transferId,p.organizationId,body.fromStoreId,body.toStoreId,body.variantId,body.quantity,'sent',p.userId,ts),
  c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,body.fromStoreId,body.variantId,-body.quantity,'transfer_sent',transferId,ts),
  c.env.DB.prepare('INSERT INTO transfer_request_keys(organization_id,key,request_hash,transfer_id,response_json,created_at) VALUES(?,?,?,?,?,?)')
   .bind(p.organizationId,body.idempotencyKey,hash,transferId,JSON.stringify(response),ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'inventory.transfer_sent',transferId,ts)
 ]);}catch(error){
  const competing=await loadPrior();
  if(competing){
   if(competing.hash===hash)return c.json(JSON.parse(competing.response));
   fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Transfer reference was used for another request.',409);
  }
  sqlError(error);
 }
 return c.json(response,201);
});
catalog.post('/inventory/transfers/:id/receive',async c=>{
 const p=requirePermission(c,'inventory:write'),transferId=c.req.param('id');
 const transfer=await c.env.DB.prepare('SELECT * FROM transfers WHERE id=? AND organization_id=?').bind(transferId,p.organizationId)
  .first<{id:string;status:string;to_store_id:string;variant_id:string;quantity:number}>();
 if(!transfer)fail('NOT_FOUND','Transfer not found.',404);
 if(transfer.status!=='sent')fail('ALREADY_RECEIVED','Transfer has already been received.',409);
 const ts=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare("UPDATE transfers SET status='received',received_at=? WHERE id=? AND organization_id=? AND status='sent'")
   .bind(ts,transferId,p.organizationId),
  c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,transfer.to_store_id,transfer.variant_id,transfer.quantity,'transfer_received',transferId,ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'inventory.transfer_received',transferId,ts)
 ]);}catch(error){sqlError(error);}
 return c.json(asData({id:transferId,status:'received',receivedAt:ts}));
});

/**
 * Chunked import endpoint. The frontend parses CSV/Excel into strongly typed rows,
 * previews validation, then submits batches of at most 50 rows.
 * A batch either commits entirely or rolls back.
 */
catalog.post('/catalog/imports',async c=>{
 const p=requirePermission(c,'catalog:price');
 const schema=z.object({dryRun:z.boolean().default(true),storeId:id.optional(),
  rows:z.array(z.object({
   name:z.string().trim().min(1).max(180),
   sku:z.string().trim().min(1).max(80),
   barcode:z.string().max(80).optional(),
   priceMinor:z.number().int().nonnegative().safe(),
   taxRateBps:z.number().int().min(0).max(10000).default(0),taxMode:z.enum(['exclusive','inclusive']).default('exclusive'),
   initialStock:z.number().int().min(0).max(1000000).default(0)
  })).min(1).max(50)
 });
 const body=parseBody(await jsonBody(c),schema);
 if(body.storeId)await belongsToStore(c,body.storeId);
 if(body.rows.some(row=>row.initialStock>0)&&!body.storeId)fail('STORE_REQUIRED','Store is required when importing opening stock.',422);
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>();
 const quota=await c.env.DB.prepare('SELECT max_products AS maxProducts FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{maxProducts:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM products WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)+body.rows.length>(quota?.maxProducts??500))fail('PLAN_LIMIT','Import exceeds the product limit on this plan.',403);
 const repeated=new Set<string>();
 const errors:{index:number;code:string;message:string}[]=[];
 for(const [i,row] of body.rows.entries()){
  const key=row.sku.toLowerCase();
  if(repeated.has(key))errors.push({index:i,code:'DUPLICATE_SKU',message:'Repeated SKU within the import batch.'});
  repeated.add(key);
 }
 const skuList=body.rows.map(row=>row.sku),placeholders=skuList.map(()=>'?').join(',');
 const existing=await c.env.DB.prepare(`SELECT sku FROM variants WHERE organization_id=? AND sku IN (${placeholders})`).bind(p.organizationId,...skuList).all();
 const duplicateSkus=new Set(existing.results.map(row=>String(row.sku).toLowerCase()));
 body.rows.forEach((row,index)=>{if(duplicateSkus.has(row.sku.toLowerCase()))errors.push({index,code:'EXISTING_SKU',message:'SKU already exists.'});});
 if(body.dryRun || errors.length)return c.json(asData({dryRun:body.dryRun,valid:errors.length===0,count:body.rows.length,errors}));
 const ts=now(),stmts:D1PreparedStatement[]=[];
 const created:{productId:string;variantId:string;sku:string}[]=[];
 for(const row of body.rows){
  const productId=apiId(),variantId=apiId();
  created.push({productId,variantId,sku:row.sku});
  stmts.push(c.env.DB.prepare('INSERT INTO products(id,organization_id,name,status,created_at) VALUES(?,?,?,?,?)')
   .bind(productId,p.organizationId,row.name,'active',ts));
  stmts.push(c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
   .bind(variantId,p.organizationId,productId,row.sku,row.barcode??null,row.name,row.priceMinor,0,org?.currency??'INR',1,row.taxRateBps,row.taxMode));
  if(row.initialStock>0&&body.storeId)stmts.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,body.storeId,variantId,row.initialStock,'import_opening',ts));
 }
 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,detail_json,created_at) VALUES(?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'catalog.imported',JSON.stringify({count:created.length}),ts));
 try{await c.env.DB.batch(stmts);}catch(err){sqlError(err);}
 return c.json(asData({dryRun:false,valid:true,created,errors:[]}),201);
});

export default catalog;

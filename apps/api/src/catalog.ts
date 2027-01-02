import { Hono } from 'hono';
import * as z from 'zod';
import { can, allocateCogsOutflow, generateStoreCode, isValidEan13, encodeBarcode, scanCodeKey } from '@storefront/domain';
import { barcodeLinkSchema, barcodeSourceSchema, barcodePromotionSchema, scanLookupSchema, productInputSchema } from '@storefront/contracts';
import { pepper, sha256 } from './security';
import type { AppEnv, ApiContext } from './types';
import { asData,apiId,now,fail,jsonBody,pageLimit,parseBody,principal,requirePermission,sqlError } from './types';

const catalog=new Hono<AppEnv>();
const id=z.string().uuid();
const aliasInput=barcodePromotionSchema.extend({format:z.enum(['auto','ean13','upca','ean8','code128']).default('auto')});
const aliasRemove=z.object({barcode:z.string().min(1).max(80)});
const aliasJson=(table:string)=>"(SELECT json_group_array(s.code) FROM variant_scan_codes s WHERE s.organization_id="+table+".organization_id AND s.variant_id="+table+".id AND s.kind='alias') AS barcodeAliasesJson";
function withAliases(row:Record<string,unknown>):Record<string,unknown>{
 const {barcodeAliasesJson,...rest}=row;
 return {...rest,barcodeAliases:JSON.parse(String(barcodeAliasesJson??'[]')) as string[]};
}
const categoryInput=z.object({name:z.string().trim().min(1).max(100)});
const variantInput=z.object({
 productId:id, name:z.string().trim().min(1).max(180),
 sku:z.string().trim().max(80).nullish(),barcode:z.string().trim().max(80).nullish(),
 unit:z.string().trim().min(1).max(24).default('pcs'),taxCode:z.string().trim().max(32).nullish(),
 priceMinor:z.number().int().nonnegative().safe(),costMinor:z.number().int().nonnegative().safe().default(0),taxRateBps:z.number().int().min(0).max(10000).default(0),
 taxMode:z.enum(['exclusive','inclusive']).default('exclusive'),trackStock:z.boolean().default(true)
});
// Patch inputs MUST not inherit .default() from create schema: otherwise a metadata
// rename silently resets tax/stock settings and trips price-only authorization.
const variantPatch=variantInput.omit({productId:true}).partial().extend({
 source:barcodeSourceSchema.optional(),
 costMinor:z.number().int().nonnegative().safe().optional(),
 unit:z.string().trim().min(1).max(24).optional(),
 taxCode:z.string().trim().max(32).nullish(),
 taxRateBps:z.number().int().min(0).max(10000).optional(),
 taxMode:z.enum(['exclusive','inclusive']).optional(),
 trackStock:z.boolean().optional()
});
const productPatch=z.object({
 name:z.string().trim().min(1).max(180).optional(),
 description:z.string().trim().max(1000).nullish(),
 brand:z.string().trim().max(120).nullish(),
 status:z.enum(['active','archived']).optional(),
 categoryId:id.nullish(),
 imageAssetId:id.nullish(),
 shopVisible:z.boolean().optional(),
 shopFeatured:z.boolean().optional(),
 shopDescription:z.string().trim().max(2000).nullish(),
 shopSort:z.number().int().min(-1000000).max(1000000).nullish()
});
const shopFields=<T extends Record<string,unknown>>(row:T)=>({...row,shopVisible:row.shopVisible===1||row.shopVisible===true,
 shopFeatured:row.shopFeatured===1||row.shopFeatured===true});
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
 const rows=await c.env.DB.prepare(`SELECT p.id,p.name,p.description,p.brand,p.status,p.category_id AS categoryId,p.image_asset_id AS imageAssetId,p.created_at AS createdAt,p.shop_visible AS shopVisible,p.shop_featured AS shopFeatured,p.shop_description AS shopDescription,p.shop_sort AS shopSort,
 v.id AS variantId,v.name AS variantName,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,
 (SELECT COALESCE(SUM(sb.quantity),0) FROM stock_balances sb WHERE sb.organization_id=p.organization_id AND sb.variant_id=v.id) AS stock
 FROM products p LEFT JOIN variants v ON v.id=(
  SELECT vv.id FROM variants vv WHERE vv.product_id=p.id AND vv.organization_id=p.organization_id ORDER BY vv.id LIMIT 1
 ) WHERE p.organization_id=? AND p.id>? AND (?='' OR p.category_id=?)
 AND (?='' OR p.name LIKE ? ESCAPE '\\' OR COALESCE(p.brand,'') LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')
 ORDER BY p.id LIMIT ?`).bind(p.organizationId,cursor,categoryId,categoryId,search,pattern,pattern,pattern,limit+1).all();
 const results=(rows.results as Record<string,unknown>[]).map(shopFields);
 const sliced=p.role==='cashier'?results.slice(0,limit).map(({costMinor,...rest})=>rest):results.slice(0,limit);
 return c.json({data:sliced,page:{cursor:results.length>limit?String(results[limit-1]?.id):null}});
});
catalog.post('/products',async c=>{
 const p=requirePermission(c,'catalog:price'),body=parseBody(await jsonBody(c),productInputSchema.extend({
  categoryId:id.nullish(),variantName:z.string().max(180).optional(),barcode:z.string().max(80).optional(),
  description:z.string().trim().max(1000).nullish(),brand:z.string().trim().max(120).nullish(),
  unit:z.string().trim().min(1).max(24).default('pcs'),taxCode:z.string().trim().max(32).nullish(),
  shopVisible:z.boolean().default(true),shopFeatured:z.boolean().default(false),shopDescription:z.string().trim().max(2000).nullish(),shopSort:z.number().int().min(-1000000).max(1000000).nullish()
 }));
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>();
 if(body.currency!==org?.currency)fail('CURRENCY_MISMATCH','Product currency must match organization currency.',422);
 if(body.categoryId){
  const cat=await c.env.DB.prepare('SELECT 1 FROM categories WHERE id=? AND organization_id=?').bind(body.categoryId,p.organizationId).first();
  if(!cat)fail('NOT_FOUND','Category not found.',404);
 }
 // The D1 BEFORE INSERT quota guards (0011/0034) count under the writer lock.
 // sqlError maps PLAN_LIMIT to 403 and the full product batch rolls back.
 const productId=apiId(),variantId=apiId(),ts=now();
 try{
 await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO products(id,organization_id,category_id,name,description,brand,status,created_at,shop_visible,shop_description,shop_sort,shop_featured) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(productId,p.organizationId,body.categoryId??null,body.name,body.description??null,body.brand??null,'active',ts,body.shopVisible?1:0,body.shopDescription??null,body.shopSort??null,body.shopFeatured?1:0),
  c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,unit,tax_code,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(variantId,p.organizationId,productId,body.sku??null,body.barcode??null,body.variantName??body.name,body.unit,body.taxCode??null,body.priceMinor,body.costMinor??0,body.currency,1,body.taxable?body.taxRateBps:0,body.taxMode),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)').bind(apiId(),p.organizationId,p.userId,'product.created',productId,ts)
 ]);
 }catch(err){sqlError(err);}
 return c.json(asData({id:productId,variantId,name:body.name,sku:body.sku,priceMinor:body.priceMinor,currency:body.currency,shopVisible:body.shopVisible,shopFeatured:body.shopFeatured}),201);
});
catalog.get('/products/:id',async c=>{
 const p=requirePermission(c,'catalog:read');const item=await c.env.DB.prepare('SELECT id,name,description,brand,status,category_id AS categoryId,image_asset_id AS imageAssetId,created_at AS createdAt,shop_visible AS shopVisible,shop_featured AS shopFeatured,shop_description AS shopDescription,shop_sort AS shopSort FROM products WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!item)fail('NOT_FOUND','Product not found.',404);
 const variants=await c.env.DB.prepare(`SELECT v.id,v.product_id AS productId,v.name,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,v.scale_plu AS scalePlu,v.is_bundle AS isBundle,${aliasJson('v')} FROM variants v WHERE v.product_id=? AND v.organization_id=?`).bind(c.req.param('id'),p.organizationId).all<Record<string,unknown>>();
 const rows=variants.results.map(withAliases);
 return c.json(asData({...shopFields(item),variants:p.role==='cashier'?rows.map(({costMinor,...row})=>row):rows}));
});
catalog.patch('/products/:id',async c=>{
 const p=requirePermission(c,'catalog:write'),body=parseBody(await jsonBody(c),productPatch);
 const row=await c.env.DB.prepare('SELECT id,name,description,brand,status,category_id AS categoryId,image_asset_id AS imageAssetId,shop_visible AS shopVisible,shop_featured AS shopFeatured,shop_description AS shopDescription,shop_sort AS shopSort FROM products WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<{id:string;name:string;description:string|null;brand:string|null;status:string;categoryId:string|null;imageAssetId:string|null;shopVisible:number;shopFeatured:number;shopDescription:string|null;shopSort:number|null}>();
 if(!row)fail('NOT_FOUND','Product not found.',404);
 if(body.categoryId){
  const cat=await c.env.DB.prepare('SELECT 1 FROM categories WHERE id=? AND organization_id=?').bind(body.categoryId,p.organizationId).first();
  if(!cat)fail('NOT_FOUND','Category not found.',404);
 }
 if(body.imageAssetId){
  const asset=await c.env.DB.prepare('SELECT 1 FROM media_assets WHERE id=? AND organization_id=?').bind(body.imageAssetId,p.organizationId).first();
  if(!asset)fail('NOT_FOUND','Media asset not found.',404);
 }
 const next={name:body.name??row.name,
  description:body.description===undefined?row.description:(body.description??null),
  brand:body.brand===undefined?row.brand:(body.brand??null),
  status:body.status??row.status,
  categoryId:body.categoryId===undefined?row.categoryId:body.categoryId,
  imageAssetId:body.imageAssetId===undefined?row.imageAssetId:body.imageAssetId,
  shopVisible:body.shopVisible===undefined?row.shopVisible===1:body.shopVisible,
  shopFeatured:body.shopFeatured===undefined?row.shopFeatured===1:body.shopFeatured,
  shopDescription:body.shopDescription===undefined?row.shopDescription:(body.shopDescription??null),
  shopSort:body.shopSort===undefined?row.shopSort:(body.shopSort??null)};
 try{await c.env.DB.prepare('UPDATE products SET name=?,description=?,brand=?,status=?,category_id=?,image_asset_id=?,shop_visible=?,shop_description=?,shop_sort=?,shop_featured=? WHERE id=? AND organization_id=?')
  .bind(next.name,next.description,next.brand,next.status,next.categoryId,next.imageAssetId,next.shopVisible?1:0,next.shopDescription,next.shopSort,next.shopFeatured?1:0,row.id,p.organizationId).run();}catch(error){sqlError(error);}
 return c.json(asData({id:row.id,...next}));
});
catalog.get('/catalog/scan-lookup',async c=>{
 const p=requirePermission(c,'catalog:read');
 const {storeId,code}=parseBody(c.req.query(),scanLookupSchema);
 const key=scanCodeKey(code);
 const scale=code.startsWith('2')&&isValidEan13(code);
 const quantity=scale?Number(code.slice(7,12)):0;
 // A single statement gives all candidates the same SQLite snapshot. Never fetch a serial
 // from another store, or treat a denied store as a catalog miss.
 const result=await c.env.DB.prepare(`
  WITH allowed AS (
   SELECT id,organization_id FROM stores st WHERE st.id=?1 AND st.organization_id=?2 AND st.active=1
    AND (?3=1 OR NOT EXISTS(SELECT 1 FROM membership_stores WHERE organization_id=?2 AND user_id=?4)
     OR EXISTS(SELECT 1 FROM membership_stores WHERE organization_id=?2 AND user_id=?4 AND store_id=?1))
  ), candidates AS (
   SELECT 1 AS rank,si.variant_id AS variantId,si.id AS serialId FROM serial_items si
    WHERE si.organization_id=?2 AND si.store_id=?1 AND si.identifier_key=?5 AND si.status='in_stock'
   UNION ALL
   SELECT 2,s.variant_id,NULL FROM variant_scan_codes s WHERE s.organization_id=?2 AND s.scan_key=?6
   UNION ALL
   SELECT 3,w.id,NULL FROM variants w WHERE w.organization_id=?2 AND w.scale_plu=?7
    AND w.measurement_mode='weighted' AND ?8>0 AND ?8%w.quantity_step=0
  ), winner AS (
   SELECT c.* FROM candidates c JOIN variants v ON v.id=c.variantId AND v.organization_id=?2
   JOIN products pr ON pr.id=v.product_id AND pr.organization_id=?2 AND pr.status='active'
   ORDER BY c.rank LIMIT 1
  )
  SELECT w.rank,si.id AS serialId,si.identifier,si.kind AS serialKind,si.warranty_months AS warrantyMonths,
   v.id,v.name,v.product_id AS productId,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,
   v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,
   v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,
   v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,
   v.scale_plu AS scalePlu,v.is_bundle AS isBundle,${aliasJson('v')}
  FROM allowed a LEFT JOIN winner w ON 1=1
  LEFT JOIN variants v ON v.id=w.variantId AND v.organization_id=a.organization_id
  LEFT JOIN serial_items si ON si.id=w.serialId AND si.organization_id=a.organization_id AND si.store_id=a.id`)
  .bind(storeId,p.organizationId,can(p.role,'members:manage')?1:0,p.userId,
   code.toUpperCase().replace(/[\s-]+/g,''),key,scale?code.slice(2,7):null,quantity).first<Record<string,unknown>>();
 if(!result)fail('NOT_FOUND','Store not found.',404);
 if(!result.id)return c.json(asData({kind:'none',variant:null}));
 const {rank,serialId,identifier,serialKind,warrantyMonths,...row}=result;
 if(p.role==='cashier')delete row.costMinor;
 const variant=withAliases(row);
 if(rank===1)return c.json(asData({kind:'serial',variant:{...variant,selectedSerialItem:{id:serialId,identifier,kind:serialKind,warrantyMonths}}}));
 if(rank===3)return c.json(asData({kind:'weighted',variant:{...variant,selectedQuantity:quantity}}));
 return c.json(asData({kind:'variant',variant}));
});
catalog.get('/variants',async c=>{
 const p=requirePermission(c,'catalog:read'),search=c.req.query('sku')??c.req.query('barcode')??'',scan=scanCodeKey(search);
 if(search.length>80)fail('INVALID_BARCODE','Scan code exceeds 80 characters.',422);
 const scanOnly=c.req.query('barcode')!==undefined?1:0;
 const productId=c.req.query('productId')??'',cursor=c.req.query('cursor')??'',limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT v.id,v.name,v.product_id AS productId,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,v.scale_plu AS scalePlu,v.is_bundle AS isBundle,${aliasJson('v')}
 FROM variants v WHERE v.organization_id=? AND (?='' OR v.product_id=?)
 AND (?='' OR v.id IN (SELECT variant_id FROM variant_scan_codes WHERE organization_id=? AND scan_key=?))
 AND (?=0 OR EXISTS(SELECT 1 FROM products p WHERE p.id=v.product_id AND p.organization_id=v.organization_id AND p.status='active'))
 AND v.id>? ORDER BY v.id LIMIT ?`)
 .bind(p.organizationId,productId,productId,search,p.organizationId,scan,scanOnly,cursor,limit+1).all<Record<string,unknown>>();
 const data=rows.results.map(withAliases);
 return c.json({data:p.role==='cashier'?data.slice(0,limit).map(({costMinor,...row})=>row):data.slice(0,limit),page:{cursor:data.length>limit?String(data[limit-1]?.id):null}});
});
catalog.post('/variants',async c=>{
 const p=requirePermission(c,'catalog:price'),body=parseBody(await jsonBody(c),variantInput);
 await belongsToProduct(c,body.productId);
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(p.organizationId).first<{currency:string}>();
 const variantId=apiId();
 try{await c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,unit,tax_code,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
 .bind(variantId,p.organizationId,body.productId,body.sku??null,body.barcode??null,body.name,body.unit,body.taxCode??null,body.priceMinor,body.costMinor,org?.currency??'INR',body.trackStock?1:0,body.taxRateBps,body.taxMode).run();}catch(err){sqlError(err);}
 return c.json(asData({id:variantId,...body,currency:org?.currency}),201);
});
catalog.patch('/variants/:id',async c=>{
 const p=requirePermission(c,'catalog:write'),body=parseBody(await jsonBody(c),variantPatch);
 if(body.trackStock!==undefined)requirePermission(c,'inventory:write');
 if(body.priceMinor!==undefined||body.costMinor!==undefined||body.taxRateBps!==undefined||body.taxMode!==undefined)
  requirePermission(c,'catalog:price');
 const row=await c.env.DB.prepare('SELECT * FROM variants WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!row)fail('NOT_FOUND','Variant not found.',404);
 if(body.trackStock===false){const component=await c.env.DB.prepare('SELECT 1 FROM bundle_components WHERE organization_id=? AND component_variant_id=? LIMIT 1').bind(p.organizationId,c.req.param('id')).first();if(component)fail('BUNDLE_COMPONENT_IN_USE','A bundle component must remain stock tracked.',409);}
 if(body.trackStock===true&&Boolean(row.is_bundle))fail('BUNDLE_HAS_NO_STOCK','Disable the bundle definition before enabling stock tracking.',409);
 // Write only the submitted fields. A scan must not restore a stale price or inventory flag.
 const columns={name:'name',sku:'sku',barcode:'barcode',unit:'unit',taxCode:'tax_code',priceMinor:'price_minor',
  costMinor:'cost_minor',trackStock:'track_stock',taxRateBps:'tax_rate_bps',taxMode:'tax_mode'};
 const keys=(Object.keys(columns) as (keyof typeof columns)[]).filter(key=>body[key]!==undefined);
 if(!keys.length)fail('VALIDATION_ERROR','No variant changes supplied.',422);
 const variantId=c.req.param('id'),db=c.env.DB;
 const statements:D1PreparedStatement[]=[];
 if(body.barcode!==undefined){
  statements.push(db.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
   SELECT ?,organization_id,?,'variant.barcode.updated',id,json_object('old',barcode,'new',?,'source',?),?
   FROM variants WHERE id=? AND organization_id=? AND barcode IS NOT ?`)
   .bind(apiId(),p.userId,body.barcode,body.source??'manual',now(),variantId,p.organizationId,body.barcode));
 }
 statements.push(db.prepare('UPDATE variants SET '+keys.map(k=>columns[k]+'=?').join(',')+' WHERE id=? AND organization_id=?')
  .bind(...keys.map(k=>k==='trackStock'?Number(body[k]):body[k]),variantId,p.organizationId));
 try{await db.batch(statements);}catch(error){sqlError(error);}
 return c.json(asData({id:c.req.param('id'),updated:true}));
});
// Allocation is a separate operation: never overwrite an existing barcode or touch price/stock.
catalog.post('/variants/:id/barcode/generate',async c=>{
 const p=requirePermission(c,'catalog:write'),variantId=parseBody(c.req.param('id'),id);
 const db=c.env.DB;
 const read=()=>db.prepare('SELECT v.barcode FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id WHERE v.id=? AND v.organization_id=? AND p.status=\'active\'').bind(variantId,p.organizationId).first<{barcode:string|null}>();
 const before=await read();
 if(!before)fail('NOT_FOUND','Active variant not found.',404);
 if(before.barcode)return c.json(asData({barcode:before.barcode}));
 for(let attempt=0;attempt<5;attempt++){
  const code=generateStoreCode(),auditId=apiId();
  // D1 batches are atomic. Conditional update protects concurrent requests.
  // Also reject existing SKU matches; the existing unique barcode index protects exact duplicates.
  const results=await db.batch([
   db.prepare(`UPDATE variants SET barcode=? WHERE id=? AND organization_id=? AND (barcode IS NULL OR barcode='')
     AND EXISTS (SELECT 1 FROM products WHERE id=variants.product_id AND organization_id=variants.organization_id AND status='active')
     AND NOT EXISTS (SELECT 1 FROM variant_scan_codes s WHERE s.organization_id=? AND s.scan_key=?)`)
     .bind(code,variantId,p.organizationId,p.organizationId,scanCodeKey(code)),
   db.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at)
    SELECT ?,?,?,'variant.barcode.generated',?,? WHERE changes()=1`).bind(auditId,p.organizationId,p.userId,variantId,now())
  ]);
  if(results[0]?.meta.changes===1)return c.json(asData({barcode:code}));
  const current=await read();
  if(!current)fail('NOT_FOUND','Active variant not found.',404);
  if(current.barcode)return c.json(asData({barcode:current.barcode}));
 }
 return fail('CONFLICT','Unable to allocate a barcode. Retry.',409);
});
// Cashier approval is deliberately limited to adding an unknown code. It cannot
// replace a primary, edit a product, promote a code or change a price.
catalog.post('/variants/:id/barcode/link',async c=>{
 const p=requirePermission(c,'sales:create'),variantId=parseBody(c.req.param('id'),id);
 if(p.role!=='cashier')fail('FORBIDDEN','This action is for approved cashier links only.',403);
 const {barcode,source,overrideToken}=parseBody(await jsonBody(c),barcodeLinkSchema);
 const db=c.env.DB,org=p.organizationId,audit=apiId(),hash=await sha256(pepper(c)+':override:'+overrideToken);
 const approved='EXISTS(SELECT 1 FROM audit_log WHERE id=? AND organization_id=?)';
 try{
  const results=await db.batch<{placement:string}>([
   db.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
    SELECT ?,g.organization_id,g.actor_id,'variant.barcode.linked',v.id,
     json_object('managerId',g.manager_id,'barcode',g.barcode,'source',?,
      'placement',CASE WHEN coalesce(v.barcode,'')='' THEN 'main' ELSE 'alternate' END),unixepoch()
    FROM barcode_link_grants g JOIN memberships m ON m.user_id=g.manager_id AND m.organization_id=g.organization_id
    JOIN variants v ON v.id=g.variant_id AND v.organization_id=g.organization_id
    JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id
    WHERE g.token_hash=? AND g.organization_id=? AND g.actor_id=? AND g.auth_session_id=?
     AND g.variant_id=? AND g.barcode=? AND g.expires_at>unixepoch()
     AND m.role IN ('owner','manager') AND m.status='active' AND pr.status='active'
     AND NOT EXISTS(SELECT 1 FROM variant_scan_codes WHERE organization_id=g.organization_id AND scan_key=?)
     AND NOT EXISTS(SELECT 1 FROM serial_items WHERE organization_id=g.organization_id AND identifier_key=?)`)
    .bind(audit,source,hash,org,p.userId,p.sessionId,variantId,barcode,scanCodeKey(barcode),barcode.toUpperCase().replace(/[\s-]+/g,'')),
   db.prepare(`INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code)
    SELECT organization_id,id,'alias',? FROM variants WHERE id=? AND organization_id=? AND coalesce(barcode,'')<>'' AND ${approved}`)
    .bind(barcode,variantId,org,audit,org),
   db.prepare(`UPDATE variants SET barcode=? WHERE id=? AND organization_id=? AND coalesce(barcode,'')='' AND ${approved}`)
    .bind(barcode,variantId,org,audit,org),
   db.prepare(`DELETE FROM barcode_link_grants WHERE token_hash=? AND organization_id=? AND ${approved}`).bind(hash,org,audit,org),
   db.prepare("SELECT json_extract(detail_json,'$.placement') AS placement FROM audit_log WHERE id=? AND organization_id=?").bind(audit,org)
  ]);
  const placement=results[4]?.results[0]?.placement;
  if(!placement)fail('LINK_NOT_APPROVED','The code is already known or approval is invalid, expired or used.',409);
  return c.json(asData({barcode,placement}));
 }catch(error){return sqlError(error);}
});
catalog.post('/variants/:id/barcode/make-main',async c=>{
 const p=requirePermission(c,'catalog:write'),variantId=parseBody(c.req.param('id'),id);
 const {barcode,source}=parseBody(await jsonBody(c),barcodePromotionSchema);
 const db=c.env.DB,org=p.organizationId,audit=apiId();
 // Read the old value inside the batch. The audit row gates every write, so a missing
 // alias cannot remove another code and a retry cannot swap the pair back.
 const authorized='EXISTS(SELECT 1 FROM audit_log WHERE id=? AND organization_id=?)';
 try{
  const result=await db.batch<{barcode:string}>([
   db.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
    SELECT ?,v.organization_id,?,'variant.barcode.promoted',v.id,json_object('old',v.barcode,'new',s.code,'source',?),?
    FROM variants v JOIN variant_scan_codes s ON s.organization_id=v.organization_id AND s.variant_id=v.id
    WHERE v.id=? AND v.organization_id=? AND s.kind='alias' AND s.code=?`)
    .bind(audit,p.userId,source,now(),variantId,org,barcode),
   db.prepare(`DELETE FROM variant_scan_codes WHERE variant_id=? AND organization_id=? AND kind='alias' AND code=? AND ${authorized}`)
    .bind(variantId,org,barcode,audit,org),
   db.prepare(`UPDATE variants SET barcode=? WHERE id=? AND organization_id=? AND ${authorized}`)
    .bind(barcode,variantId,org,audit,org),
   db.prepare(`INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code)
    SELECT organization_id,target_id,'alias',json_extract(detail_json,'$.old') FROM audit_log a
    WHERE a.id=? AND organization_id=? AND trim(json_extract(detail_json,'$.old'))<>''
     AND lower(trim(json_extract(detail_json,'$.old')))<>lower(trim(?))
     AND NOT EXISTS(SELECT 1 FROM variant_scan_codes s WHERE s.organization_id=a.organization_id
      AND s.variant_id=a.target_id AND s.kind='alias' AND s.code=json_extract(a.detail_json,'$.old'))`)
    .bind(audit,org,barcode),
   db.prepare('SELECT barcode FROM variants WHERE id=? AND organization_id=?').bind(variantId,org)
  ]);
  if(result[4]?.results[0]?.barcode!==barcode)fail('NOT_FOUND','Alternate barcode not found.',404);
 }catch(error){sqlError(error);}
 return c.json(asData({barcode}));
});
catalog.post('/variants/:id/barcode-aliases',async c=>{
 const p=requirePermission(c,'catalog:write'),variantId=parseBody(c.req.param('id'),id),body=parseBody(await jsonBody(c),aliasInput);
 try{encodeBarcode(body.barcode,body.format);}catch{fail('INVALID_BARCODE','Invalid barcode or check digit for the selected format.',422);}
 const db=c.env.DB;
 if(!await db.prepare('SELECT 1 FROM variants WHERE id=? AND organization_id=?').bind(variantId,p.organizationId).first())fail('NOT_FOUND','Variant not found.',404);
 try{await db.batch([
  db.prepare("INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) SELECT ?,?,'alias',? WHERE NOT EXISTS(SELECT 1 FROM variant_scan_codes WHERE organization_id=? AND variant_id=? AND kind='alias' AND code=?)").bind(p.organizationId,variantId,body.barcode,p.organizationId,variantId,body.barcode),
  db.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) SELECT ?,?,?,'variant.barcode.alias.added',?,?,? WHERE changes()=1").bind(apiId(),p.organizationId,p.userId,variantId,JSON.stringify({barcode:body.barcode,source:body.source}),now())
 ]);}catch(error){sqlError(error);}
 return c.json(asData({barcode:body.barcode}));
});
catalog.post('/variants/:id/barcode-aliases/remove',async c=>{
 const p=requirePermission(c,'catalog:write'),variantId=parseBody(c.req.param('id'),id),body=parseBody(await jsonBody(c),aliasRemove),db=c.env.DB;
 if(!await db.prepare('SELECT 1 FROM variants WHERE id=? AND organization_id=?').bind(variantId,p.organizationId).first())fail('NOT_FOUND','Variant not found.',404);
 await db.batch([
  db.prepare("DELETE FROM variant_scan_codes WHERE organization_id=? AND variant_id=? AND kind='alias' AND code=?").bind(p.organizationId,variantId,body.barcode),
  db.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) SELECT ?,?,?,'variant.barcode.alias.removed',?,? WHERE changes()=1").bind(apiId(),p.organizationId,p.userId,variantId,now())
 ]);
 return c.json(asData({barcode:body.barcode}));
});
catalog.get('/pos/bootstrap',async c=>{
 const p=requirePermission(c,'catalog:read'),storeId=c.req.query('storeId')??'';
 if(storeId)await belongsToStore(c,storeId);
 // Explicit page mode keeps legacy API clients compatible and bounds each new register response.
 if(c.req.query('paged')==='1'){
  const cursor=c.req.query('cursor')??'',q=(c.req.query('search')??'').trim().toLowerCase(),category=c.req.query('categoryId')??'';
  if((cursor&&!id.safeParse(cursor).success)||(category&&!id.safeParse(category).success)||q.length>120)fail('VALIDATION_ERROR','Invalid register catalog cursor, category or search.',422);
  const limit=pageLimit(c.req.query('limit'));
  const rows=await c.env.DB.prepare(`SELECT v.id,v.product_id AS productId,v.name,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,
   v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,${aliasJson('v')},
   pr.name AS productName,pr.description AS productDescription,pr.brand AS productBrand,pr.category_id AS categoryId,pr.image_asset_id AS imageAssetId,pr.created_at AS createdAt
   FROM variants v JOIN products pr ON pr.id=v.product_id AND pr.organization_id=v.organization_id AND pr.status='active'
   WHERE v.organization_id=? AND v.id>? AND (?='' OR pr.category_id=?)
   AND (?='' OR instr(lower(pr.name),?)>0 OR instr(lower(v.name),?)>0 OR instr(lower(COALESCE(v.sku,'')),?)>0 OR instr(lower(COALESCE(v.barcode,'')),?)>0
   OR EXISTS(SELECT 1 FROM variant_scan_codes sc WHERE sc.organization_id=v.organization_id AND sc.variant_id=v.id AND instr(lower(sc.code),?)>0))
   ORDER BY v.id LIMIT ?`).bind(p.organizationId,cursor,category,category,q,q,q,q,q,q,limit+1).all<Record<string,unknown>>();
  const selected=rows.results.slice(0,limit),byProduct=new Map<string,Record<string,unknown>&{variants:Record<string,unknown>[]}>();
  for(const row of selected){
   const {productName,productDescription,productBrand,categoryId,imageAssetId,createdAt,...raw}=row;
   const variant=withAliases(raw);
   if(p.role==='cashier')delete variant.costMinor;
   const pid=String(raw.productId),prior=byProduct.get(pid);
   if(prior)prior.variants.push(variant);
   else byProduct.set(pid,{id:pid,name:productName,description:productDescription,brand:productBrand,categoryId,imageAssetId,createdAt,status:'active',variants:[variant]});
  }
  const nextCursor=rows.results.length>limit?String(selected.at(-1)?.id):null;
  return c.json(asData({categories:[],products:[...byProduct.values()],stock:[],nextCursor}));
 }
 const [cats,prods,vars,stockRows]=await Promise.all([
  c.env.DB.prepare('SELECT id,name FROM categories WHERE organization_id=? ORDER BY name').bind(p.organizationId).all(),
  c.env.DB.prepare('SELECT id,name,description,brand,status,category_id AS categoryId,image_asset_id AS imageAssetId,created_at AS createdAt FROM products WHERE organization_id=? ORDER BY name').bind(p.organizationId).all<Record<string,unknown>>(),
  c.env.DB.prepare(`SELECT v.id,v.product_id AS productId,v.name,v.sku,v.barcode,v.unit,v.tax_code AS taxCode,v.price_minor AS priceMinor,v.cost_minor AS costMinor,v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,v.scale_plu AS scalePlu,v.is_bundle AS isBundle,${aliasJson('v')} FROM variants v WHERE v.organization_id=? ORDER BY v.id`).bind(p.organizationId).all<Record<string,unknown>>(),
  storeId?c.env.DB.prepare('SELECT store_id AS storeId,variant_id AS variantId,quantity,version,low_stock_threshold AS lowStockThreshold FROM stock_balances WHERE organization_id=? AND store_id=?').bind(p.organizationId,storeId).all():Promise.resolve({results:[]})
 ]);
 const byProd=new Map<string,Record<string,unknown>[]>();
 for(const raw of vars.results.map(withAliases)){
  const v=p.role==='cashier'?(()=>{const{costMinor,...rest}=raw;return rest;})():raw;
  const pid=String(raw.productId);
  byProd.set(pid,[...(byProd.get(pid)??[]),v]);
 }
 const products=prods.results.map(pr=>({...pr,variants:byProd.get(String(pr.id))??[]}));
 return c.json(asData({categories:cats.results,products,stock:stockRows.results}));
});
catalog.get('/inventory',async c=>{
 const p=requirePermission(c,'inventory:read'),storeId=c.req.query('storeId')??'';
 if(storeId)await belongsToStore(c,storeId);
 const cursor=c.req.query('cursor')??'',limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT b.store_id AS storeId,b.variant_id AS variantId,b.quantity,b.version,b.low_stock_threshold AS lowStockThreshold,
 b.avg_cost_minor AS avgCostMinor,b.total_cost_minor AS totalCostMinor,v.name,v.sku,v.barcode,v.unit,
 v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,v.quantity_step AS quantityStep,
 v.price_minor AS priceMinor FROM stock_balances b JOIN variants v ON v.id=b.variant_id
 WHERE b.organization_id=? AND (?='' OR b.store_id=?) AND b.variant_id>? ORDER BY b.variant_id LIMIT ?`)
 .bind(p.organizationId,storeId,storeId,cursor,limit+1).all<Record<string,unknown>>();
 const sliced=rows.results.slice(0,limit).map(r=>{
  if(p.role==='cashier'){const{avgCostMinor,totalCostMinor,...rest}=r;return rest;}
  const qty=Math.max(0,Number(r.quantity??0)),price=Number(r.priceMinor??0);
  const basis=Number(r.priceBasisQuantity??1);
  return {...r,retailValueMinor:Number((BigInt(qty)*BigInt(price)+BigInt(basis)/2n)/BigInt(basis))};
 });
 return c.json({data:sliced,page:{cursor:rows.results.length>limit?String(rows.results[limit-1]?.variantId):null}});
});
catalog.patch('/inventory/threshold',async c=>{
 const p=requirePermission(c,'inventory:write');
 const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,lowStockThreshold:z.number().int().min(0).max(1000000)}));
 await belongsToStore(c,body.storeId);
 const variant=await c.env.DB.prepare('SELECT 1 FROM variants WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId).first();
 if(!variant)fail('NOT_FOUND','Variant not found.',404);
 await c.env.DB.prepare(`INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version,low_stock_threshold)
  VALUES(?,?,?,0,0,?) ON CONFLICT(organization_id,store_id,variant_id)
  DO UPDATE SET low_stock_threshold=excluded.low_stock_threshold`)
  .bind(p.organizationId,body.storeId,body.variantId,body.lowStockThreshold).run();
 return c.json(asData(body));
});
catalog.get('/inventory/movements',async c=>{
 const p=requirePermission(c,'inventory:read'),limit=pageLimit(c.req.query('limit'));
 const storeId=c.req.query('storeId')??'',variantId=c.req.query('variantId')??'';
 if(storeId)await belongsToStore(c,storeId);
 const rows=await c.env.DB.prepare(`SELECT id,store_id AS storeId,variant_id AS variantId,delta,reason,reference_id AS referenceId,
 unit_cost_minor AS unitCostMinor,cost_delta_minor AS costDeltaMinor,created_at AS createdAt
 FROM stock_movements WHERE organization_id=? AND (?='' OR store_id=?) AND (?='' OR variant_id=?) ORDER BY created_at DESC LIMIT ?`)
  .bind(p.organizationId,storeId,storeId,variantId,variantId,limit).all<Record<string,unknown>>();
 const data=p.role==='cashier'?rows.results.map(({unitCostMinor,costDeltaMinor,...rest})=>rest):rows.results;
 return c.json(asData(data));
});
catalog.post('/inventory/adjustments',async c=>{
 const p=requirePermission(c,'inventory:write');
 const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,delta:z.number().int().safe(),reason:z.string().trim().min(3).max(200),unitCostMinor:z.number().int().nonnegative().safe().optional(),totalCostMinor:z.number().int().nonnegative().safe().optional()}));
 if(body.delta===0)fail('VALIDATION_ERROR','Adjustment cannot be zero.',422);
 await belongsToStore(c,body.storeId);
 const variant=await c.env.DB.prepare('SELECT cost_minor AS costMinor FROM variants WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId).first<{costMinor:number}>();
 if(!variant)fail('NOT_FOUND','Variant not found.',404);
 const sb=await c.env.DB.prepare('SELECT quantity,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id=?')
  .bind(p.organizationId,body.storeId,body.variantId).first<{quantity:number;totalCostMinor:number;avgCostMinor:number}>();
 const fallbackUnit=(sb?.avgCostMinor&&Number(sb.avgCostMinor)>0)?Number(sb.avgCostMinor):Number(variant.costMinor??0);
 let unitCostMinor=0,costDeltaMinor=0;
 if(body.delta>0){
  if(body.totalCostMinor!==undefined){costDeltaMinor=body.totalCostMinor;unitCostMinor=Math.round(costDeltaMinor/body.delta);}
  else{unitCostMinor=body.unitCostMinor!==undefined?body.unitCostMinor:fallbackUnit;
   const totalBig=BigInt(body.delta)*BigInt(unitCostMinor);
   if(totalBig>BigInt(Number.MAX_SAFE_INTEGER))fail('MONEY_OVERFLOW','Cost exceeds safe integer limit.',422);
   costDeltaMinor=Number(totalBig);}
 }else{
  const out=allocateCogsOutflow(Number(sb?.quantity??0),Number(sb?.totalCostMinor??0),-body.delta,fallbackUnit);
  unitCostMinor=out.unitCostMinor;
  costDeltaMinor=-out.totalCostMinor;
 }
 const movement=apiId(),ts=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .bind(movement,p.organizationId,body.storeId,body.variantId,body.delta,body.reason,unitCostMinor,costDeltaMinor,ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'inventory.adjusted',body.variantId,JSON.stringify({...body,unitCostMinor,costDeltaMinor}),ts)
 ]);}catch(err){sqlError(err);}
 const balance=await c.env.DB.prepare('SELECT quantity,version,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id=?').bind(p.organizationId,body.storeId,body.variantId).first();
 return c.json(asData({id:movement,...body,unitCostMinor,costDeltaMinor,balance}),201);
});
catalog.post('/inventory/revalue',async c=>{
 const p=requirePermission(c,'inventory:write');
 if(!can(p.role,'catalog:price'))fail('FORBIDDEN','You do not have permission to perform this action.',403);
 const body=parseBody(await jsonBody(c),z.object({storeId:id,variantId:id,newUnitCostMinor:z.number().int().nonnegative().safe(),reason:z.string().trim().min(3).max(200)}));
 await belongsToStore(c,body.storeId);
 const variant=await c.env.DB.prepare('SELECT id FROM variants WHERE id=? AND organization_id=?').bind(body.variantId,p.organizationId).first();
 if(!variant)fail('NOT_FOUND','Variant not found.',404);
 const sb=await c.env.DB.prepare('SELECT quantity,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id=?')
  .bind(p.organizationId,body.storeId,body.variantId).first<{quantity:number;totalCostMinor:number;avgCostMinor:number}>();
 const qty=Number(sb?.quantity??0),oldTotal=Number(sb?.totalCostMinor??0),oldAvg=Number(sb?.avgCostMinor??0);
 let costDeltaMinor=0;
 if(qty>0){
  const nextTotalBig=BigInt(qty)*BigInt(body.newUnitCostMinor);
  if(nextTotalBig>BigInt(Number.MAX_SAFE_INTEGER))fail('MONEY_OVERFLOW','Revaluation exceeds safe integer limit.',422);
  costDeltaMinor=Number(nextTotalBig)-oldTotal;
 }
 const movementId=apiId(),auditId=apiId(),ts=now();
 try{await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .bind(movementId,p.organizationId,body.storeId,body.variantId,0,'revaluation',auditId,body.newUnitCostMinor,costDeltaMinor,ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(auditId,p.organizationId,p.userId,'inventory.revalued',body.variantId,JSON.stringify({storeId:body.storeId,oldAvgCostMinor:oldAvg,oldTotalCostMinor:oldTotal,newUnitCostMinor:body.newUnitCostMinor,costDeltaMinor,reason:body.reason}),ts)
 ]);}catch(err){sqlError(err);}
 const balance=await c.env.DB.prepare('SELECT quantity,version,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id=?').bind(p.organizationId,body.storeId,body.variantId).first();
 return c.json(asData({id:movementId,storeId:body.storeId,variantId:body.variantId,newUnitCostMinor:body.newUnitCostMinor,costDeltaMinor,balance}),201);
});
const customerInput=z.object({name:z.string().trim().min(1).max(180),email:z.string().email().max(254).nullish(),phone:z.string().max(40).nullish(),notes:z.string().max(1000).nullish(),taxId:z.string().trim().max(40).nullish()});
catalog.get('/customers',async c=>{
 const p=requirePermission(c,'sales:create'),query=(c.req.query('search')??'').trim().slice(0,100),limit=pageLimit(c.req.query('limit'));
 const rows=await c.env.DB.prepare(`SELECT c.id,c.name,c.email,c.phone,c.notes,c.tax_id AS taxId,c.created_at AS createdAt,
  COALESCE((SELECT COUNT(*) FROM orders o WHERE o.organization_id=c.organization_id AND o.customer_id=c.id AND o.status IN ('completed','partially_returned','returned')),0) AS orderCount,
  COALESCE((SELECT SUM(o.total_minor) FROM orders o WHERE o.organization_id=c.organization_id AND o.customer_id=c.id AND o.status IN ('completed','partially_returned','returned')),0) AS lifetimeMinor
  FROM customers c
  WHERE c.organization_id=? AND (?='' OR c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?) ORDER BY c.created_at DESC LIMIT ?`)
  .bind(p.organizationId,query,'%'+query+'%','%'+query+'%','%'+query+'%',limit).all<Record<string,unknown>>();
 const data=p.role==='cashier'?rows.results.map(({lifetimeMinor,...rest})=>rest):rows.results;
 return c.json(asData(data));
});
catalog.post('/customers',async c=>{
 const p=requirePermission(c,'sales:create'),body=parseBody(await jsonBody(c),customerInput),id=apiId(),ts=now();
 await c.env.DB.prepare('INSERT INTO customers(id,organization_id,name,email,phone,notes,tax_id,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,p.organizationId,body.name,body.email??null,body.phone??null,body.notes??null,body.taxId??null,ts).run();
 return c.json(asData({id,...body,createdAt:ts}),201);
});
catalog.get('/customers/:id',async c=>{
 const p=requirePermission(c,'sales:create');
 const row=await c.env.DB.prepare(`SELECT c.id,c.name,c.email,c.phone,c.notes,c.tax_id AS taxId,c.created_at AS createdAt,
  COALESCE((SELECT COUNT(*) FROM orders o WHERE o.organization_id=c.organization_id AND o.customer_id=c.id AND o.status IN ('completed','partially_returned','returned')),0) AS orderCount,
  COALESCE((SELECT SUM(o.total_minor) FROM orders o WHERE o.organization_id=c.organization_id AND o.customer_id=c.id AND o.status IN ('completed','partially_returned','returned')),0) AS lifetimeMinor
  FROM customers c WHERE c.id=? AND c.organization_id=?`).bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!row)fail('NOT_FOUND','Customer not found.',404);
 if(p.role==='cashier'){const{lifetimeMinor,...rest}=row!;return c.json(asData(rest));}
 return c.json(asData(row));
});
catalog.patch('/customers/:id',async c=>{
 const p=requirePermission(c,'sales:read'),body=parseBody(await jsonBody(c),customerInput.partial());
 const row=await c.env.DB.prepare('SELECT id,name,email,phone,notes,tax_id AS taxId FROM customers WHERE id=? AND organization_id=?').bind(c.req.param('id'),p.organizationId).first<Record<string,unknown>>();
 if(!row)fail('NOT_FOUND','Customer not found.',404);
 const next={name:body.name??row.name,email:body.email===undefined?row.email:body.email,phone:body.phone===undefined?row.phone:body.phone,notes:body.notes===undefined?row.notes:body.notes,taxId:body.taxId===undefined?row.taxId:body.taxId};
 await c.env.DB.prepare('UPDATE customers SET name=?,email=?,phone=?,notes=?,tax_id=? WHERE id=? AND organization_id=?')
 .bind(next.name,next.email,next.phone,next.notes,next.taxId,c.req.param('id'),p.organizationId).run();
 return c.json(asData({id:c.req.param('id'),...next}));
});

catalog.get('/inventory/transfers',async c=>{
 const p=requirePermission(c,'inventory:read');
 const rows=await c.env.DB.prepare(`SELECT id,from_store_id AS fromStoreId,to_store_id AS toStoreId,variant_id AS variantId,
 quantity,status,created_at AS createdAt,received_at AS receivedAt
 FROM transfers WHERE organization_id=? ORDER BY created_at DESC LIMIT 100`).bind(p.organizationId).all<Record<string,unknown>>();
 const lineRows=await c.env.DB.prepare('SELECT transfer_id AS transferId,variant_id AS variantId,quantity FROM transfer_lines WHERE organization_id=?')
  .bind(p.organizationId).all<{transferId:string;variantId:string;quantity:number}>();
 const byTransfer=new Map<string,{variantId:string;quantity:number}[]>();
 for(const l of lineRows.results)byTransfer.set(l.transferId,[...(byTransfer.get(l.transferId)??[]),{variantId:l.variantId,quantity:l.quantity}]);
 const data=rows.results.map(r=>({...r,lines:byTransfer.get(String(r.id))??[{variantId:String(r.variantId),quantity:Number(r.quantity)}]}));
 return c.json(asData(data));
});
catalog.post('/inventory/transfers',async c=>{
 const p=requirePermission(c,'inventory:write');
 const lineSchema=z.object({variantId:id,quantity:z.number().int().positive().max(1000000)});
 const body=parseBody(await jsonBody(c),z.object({
  idempotencyKey:id,fromStoreId:id,toStoreId:id,
  variantId:id.optional(),quantity:z.number().int().positive().max(1000000).optional(),
  lines:z.array(lineSchema).min(1).max(100).optional()
 }).refine(v=>(v.lines!==undefined)!==(v.variantId!==undefined&&v.quantity!==undefined),{message:'Provide lines or variantId+quantity.'}));
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Transfer requires matching Idempotency-Key header and body.',422);
 const lines=body.lines??[{variantId:body.variantId!,quantity:body.quantity!}];
 if(new Set(lines.map(l=>l.variantId)).size!==lines.length)
  fail('DUPLICATE_TRANSFER_LINE','Duplicate variant in transfer.',422);
 const hash=await sha256(JSON.stringify({fromStoreId:body.fromStoreId,toStoreId:body.toStoreId,lines}));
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
 const placeholders=lines.map(()=>'?').join(',');
 const foundVariants=await c.env.DB.prepare(`SELECT id,cost_minor AS costMinor FROM variants WHERE organization_id=? AND id IN (${placeholders})`)
  .bind(p.organizationId,...lines.map(l=>l.variantId)).all<{id:string;costMinor:number}>();
 if(foundVariants.results.length!==lines.length)fail('NOT_FOUND','Variant not found.',404);
 const variantCostMap=new Map(foundVariants.results.map(v=>[v.id,Number(v.costMinor??0)]));
 const srcBalances=await c.env.DB.prepare(`SELECT variant_id AS variantId,quantity,total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor
  FROM stock_balances WHERE organization_id=? AND store_id=? AND variant_id IN (${placeholders})`)
  .bind(p.organizationId,body.fromStoreId,...lines.map(l=>l.variantId)).all<{variantId:string;quantity:number;totalCostMinor:number;avgCostMinor:number}>();
 const balMap=new Map(srcBalances.results.map(b=>[b.variantId,b]));
 const transferId=apiId(),ts=now(),first=lines[0]!,response=asData({id:transferId,
  fromStoreId:body.fromStoreId,toStoreId:body.toStoreId,
  variantId:first.variantId,quantity:first.quantity,lines,status:'sent',createdAt:ts,receivedAt:null});
 const stmts:D1PreparedStatement[]=[
  c.env.DB.prepare('INSERT INTO transfers(id,organization_id,from_store_id,to_store_id,variant_id,quantity,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
   .bind(transferId,p.organizationId,body.fromStoreId,body.toStoreId,first.variantId,first.quantity,'sent',p.userId,ts),
  c.env.DB.prepare('INSERT INTO transfer_request_keys(organization_id,key,request_hash,transfer_id,response_json,created_at) VALUES(?,?,?,?,?,?)')
   .bind(p.organizationId,body.idempotencyKey,hash,transferId,JSON.stringify(response),ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'inventory.transfer_sent',transferId,JSON.stringify({lineCount:lines.length}),ts)
 ];
 for(const l of lines){
  const sb=balMap.get(l.variantId);
  const fallbackUnit=(sb?.avgCostMinor&&Number(sb.avgCostMinor)>0)?Number(sb.avgCostMinor):(variantCostMap.get(l.variantId)??0);
  const out=allocateCogsOutflow(Number(sb?.quantity??0),Number(sb?.totalCostMinor??0),l.quantity,fallbackUnit);
  stmts.push(c.env.DB.prepare('INSERT INTO transfer_lines(id,transfer_id,organization_id,variant_id,quantity,unit_cost_minor,total_cost_minor) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),transferId,p.organizationId,l.variantId,l.quantity,out.unitCostMinor,out.totalCostMinor));
  stmts.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,body.fromStoreId,l.variantId,-l.quantity,'transfer_sent',transferId,out.unitCostMinor,-out.totalCostMinor,ts));
 }
 try{await c.env.DB.batch(stmts);}catch(error){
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
 const lineRows=await c.env.DB.prepare('SELECT variant_id AS variantId,quantity,unit_cost_minor AS unitCostMinor,total_cost_minor AS totalCostMinor FROM transfer_lines WHERE organization_id=? AND transfer_id=?')
  .bind(p.organizationId,transferId).all<{variantId:string;quantity:number;unitCostMinor:number;totalCostMinor:number}>();
 const lines=lineRows.results.length>0?lineRows.results:[{variantId:transfer.variant_id,quantity:transfer.quantity,unitCostMinor:0,totalCostMinor:0}];
 const ts=now();
 const stmts:D1PreparedStatement[]=[
  c.env.DB.prepare("UPDATE transfers SET status='received',received_at=? WHERE id=? AND organization_id=? AND status='sent'")
   .bind(ts,transferId,p.organizationId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'inventory.transfer_received',transferId,ts)
 ];
 for(const l of lines){
  stmts.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,transfer.to_store_id,l.variantId,l.quantity,'transfer_received',transferId,Number(l.unitCostMinor??0),Number(l.totalCostMinor??0),ts));
 }
 try{await c.env.DB.batch(stmts);}catch(error){sqlError(error);}
 return c.json(asData({id:transferId,status:'received',receivedAt:ts}));
});


const importModes=z.enum(['strict','ignore','update']);
const stockModes=z.enum(['preserve','add','set']);
const batchDigest=z.string().regex(/^[0-9a-f]{64}$/);

catalog.post('/catalog/import-jobs',async c=>{
 const p=requirePermission(c,'catalog:price');
 if(!can(p.role,'catalog:write')||!can(p.role,'inventory:write'))
  fail('FORBIDDEN','Catalog imports with stock valuations require catalog and inventory rights.',403);
 const body=parseBody(await jsonBody(c),z.object({
  storeId:id.optional(),existingSkuMode:importModes.default('ignore'),
  stockMode:stockModes.default('preserve'),
  batchHashes:z.array(batchDigest).min(1).max(200)
 }));
 if(new Set(body.batchHashes).size!==body.batchHashes.length)
  fail('DUPLICATE_IMPORT_BATCH','Each import manifest batch must be unique.',422);
 if(body.storeId)await belongsToStore(c,body.storeId);
 if(body.stockMode!=='preserve'&&!body.storeId)
  fail('STORE_REQUIRED','Select a store for stock changes.',422);
 const manifestHash=await sha256(JSON.stringify({
  storeId:body.storeId??null,existingSkuMode:body.existingSkuMode,
  stockMode:body.stockMode,batchHashes:body.batchHashes
 }));
 const query=()=>c.env.DB.prepare(`SELECT id,applied_batches AS appliedBatches,total_batches AS totalBatches,
  completed_at AS completedAt FROM catalog_import_jobs
  WHERE organization_id=? AND manifest_hash=?`).bind(p.organizationId,manifestHash)
  .first<{id:string;appliedBatches:number;totalBatches:number;completedAt:number|null}>();
 let job=await query();
 if(!job){
  const idValue=apiId(),ts=now();
  try{
   await c.env.DB.prepare(`INSERT INTO catalog_import_jobs
    (id,organization_id,actor_id,manifest_hash,store_id,existing_sku_mode,stock_mode,
     batch_hashes_json,total_batches,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(idValue,p.organizationId,p.userId,manifestHash,body.storeId??null,
      body.existingSkuMode,body.stockMode,JSON.stringify(body.batchHashes),body.batchHashes.length,ts,ts).run();
  }catch(error){
   // Two tabs can register the same manifest. The unique index guarantees
   // one immutable job; reuse it instead of allocating duplicate stock writes.
   const existing=await query();
   if(!existing)sqlError(error);
  }
  job=await query();
 }
 if(!job)fail('IMPORT_UNAVAILABLE','Could not create the import plan.',503);
 const completed=await c.env.DB.prepare(`SELECT batch_index AS batchIndex,response_json AS responseJson
  FROM catalog_import_batch_receipts WHERE job_id=? ORDER BY batch_index`)
  .bind(job.id).all<{batchIndex:number;responseJson:string}>();
 return c.json(asData({...job,resumed:job.appliedBatches>0,
  completedBatches:completed.results.map(r=>r.batchIndex)}),job.appliedBatches>0?200:201);
});

// A second physical shipment is NOT a retry of the original file.
// A tenant-scoped supplier reference creates exactly one new receipt job.
// Repeating the same reference (even after losing the response) returns that job.
catalog.post('/catalog/import-jobs/:id/new-delivery',async c=>{
 const p=requirePermission(c,'catalog:price');
 if(!can(p.role,'catalog:write')||!can(p.role,'inventory:write'))
  fail('FORBIDDEN','Recording physical deliveries requires catalog and inventory permissions.',403);
 const body=parseBody(await jsonBody(c),z.object({
  deliveryReference:z.string().trim().min(4).max(80),
  confirmPhysicalReceipt:z.literal(true)
 }));
 if(/[\u0000-\u001f\u007f]/.test(body.deliveryReference))
  fail('INVALID_DELIVERY_REFERENCE','Delivery references cannot contain control characters.',422);
 const normalized=body.deliveryReference.normalize('NFKC').trim().replace(/\s+/g,' ');
 if(normalized.length<4||normalized.length>80)
  fail('INVALID_DELIVERY_REFERENCE','A supplier delivery reference must contain 4–80 characters after normalization.',422);
 const referenceKey=normalized.toLowerCase();
 const source=await c.env.DB.prepare(`SELECT id,manifest_hash AS manifestHash,store_id AS storeId,
  existing_sku_mode AS existingSkuMode,stock_mode AS stockMode,
  batch_hashes_json AS batchHashesJson,total_batches AS totalBatches,
  applied_batches AS appliedBatches,completed_at AS completedAt
  FROM catalog_import_jobs WHERE id=? AND organization_id=? AND source_job_id IS NULL`)
  .bind(c.req.param('id'),p.organizationId).first<{
   id:string;manifestHash:string;storeId:string|null;existingSkuMode:string;
   stockMode:string;batchHashesJson:string;totalBatches:number;
   appliedBatches:number;completedAt:number|null
  }>();
 if(!source)fail('IMPORT_NOT_FOUND','Original import job does not exist for this business.',404);
 if(source.stockMode!=='add'||source.existingSkuMode!=='update'||!source.storeId)
  fail('DELIVERY_MODE_REQUIRED','New physical deliveries require Update matching SKUs and Add stock in a selected store.',422);
 if(source.completedAt===null||source.appliedBatches!==source.totalBatches)
  fail('IMPORT_SOURCE_INCOMPLETE','Finish or recover the original import before starting a separate physical delivery.',409);
 const findJob=()=>c.env.DB.prepare(`SELECT id,applied_batches AS appliedBatches,total_batches AS totalBatches,
  completed_at AS completedAt,delivery_reference AS deliveryReference
  FROM catalog_import_jobs
  WHERE organization_id=? AND source_job_id=? AND delivery_reference_key=?`)
  .bind(p.organizationId,source.id,referenceKey)
  .first<{id:string;appliedBatches:number;totalBatches:number;completedAt:number|null;deliveryReference:string}>();
 let job=await findJob();
 if(!job){
  const idValue=apiId(),ts=now();
  const manifestHash=await sha256(JSON.stringify({
   newDeliveryFrom:source.id,originalManifestHash:source.manifestHash,
   deliveryReferenceKey:referenceKey
  }));
  try{
   await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO catalog_import_jobs
    (id,organization_id,actor_id,manifest_hash,store_id,existing_sku_mode,stock_mode,
     batch_hashes_json,total_batches,created_at,updated_at,
     source_job_id,delivery_reference,delivery_reference_key)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
     .bind(idValue,p.organizationId,p.userId,manifestHash,source.storeId,
       source.existingSkuMode,source.stockMode,source.batchHashesJson,
       source.totalBatches,ts,ts,source.id,normalized,referenceKey),
    c.env.DB.prepare(`INSERT INTO audit_log
     (id,organization_id,actor_id,action,target_id,detail_json,created_at)
     VALUES(?,?,?,?,?,?,?)`)
     .bind(apiId(),p.organizationId,p.userId,'catalog.delivery_authorized',idValue,
       JSON.stringify({sourceJobId:source.id,deliveryReference:normalized,storeId:source.storeId}),ts)
   ]);
  }catch(err){
   // A second tab may have won the UNIQUE(source,delivery reference)
   // race. Reuse only the exact same immutable job, never create two.
   const existing=await findJob();
   if(!existing)sqlError(err);
  }
  job=await findJob();
 }
 if(!job)fail('IMPORT_UNAVAILABLE','Cannot register this physical delivery.',503);
 const receipts=await c.env.DB.prepare(`SELECT batch_index AS batchIndex
  FROM catalog_import_batch_receipts WHERE job_id=? ORDER BY batch_index`)
  .bind(job.id).all<{batchIndex:number}>();
 return c.json(asData({...job,sourceJobId:source.id,newDelivery:true,
  resumed:job.appliedBatches>0,completedBatches:receipts.results.map(r=>r.batchIndex)
 }),job.appliedBatches>0?200:201);
});

catalog.get('/catalog/import-jobs',async c=>{
 const p=requirePermission(c,'catalog:price');
 const rows=await c.env.DB.prepare(`SELECT id,store_id AS storeId,
  existing_sku_mode AS existingSkuMode,stock_mode AS stockMode,
  source_job_id AS sourceJobId,delivery_reference AS deliveryReference,
  total_batches AS totalBatches,applied_batches AS appliedBatches,
  created_at AS createdAt,updated_at AS updatedAt,completed_at AS completedAt
  FROM catalog_import_jobs WHERE organization_id=?
  ORDER BY created_at DESC LIMIT 15`).bind(p.organizationId).all();
 return c.json(asData(rows.results));
});

catalog.get('/catalog/import-jobs/:id',async c=>{
 const p=requirePermission(c,'catalog:price');
 const job=await c.env.DB.prepare(`SELECT id,store_id AS storeId,
  existing_sku_mode AS existingSkuMode,stock_mode AS stockMode,
  source_job_id AS sourceJobId,delivery_reference AS deliveryReference,
  total_batches AS totalBatches,applied_batches AS appliedBatches,
  created_at AS createdAt,updated_at AS updatedAt,completed_at AS completedAt
  FROM catalog_import_jobs WHERE organization_id=? AND id=?`)
  .bind(p.organizationId,c.req.param('id')).first();
 if(!job)fail('NOT_FOUND','Import job not found.',404);
 const rows=await c.env.DB.prepare(`SELECT batch_index AS batchIndex,response_json AS responseJson
  FROM catalog_import_batch_receipts WHERE job_id=? ORDER BY batch_index`)
  .bind(c.req.param('id')).all<{batchIndex:number;responseJson:string}>();
 return c.json(asData({...job,receipts:rows.results.map(r=>({
  batchIndex:r.batchIndex,response:JSON.parse(r.responseJson)
 }))}));
});

/**
 * Chunked import endpoint. The frontend parses CSV/Excel/WooCommerce sheets into typed batches
 * (<= 50 products / <= 150 variants per request), previews validation, then commits atomically.
 */
catalog.post('/catalog/imports',async c=>{
 const p=requirePermission(c,'catalog:price');
 const importVariantSchema=z.object({
  variantName:z.string().trim().min(1).max(180).optional(),
  sku:z.string().trim().min(1).max(80),
  barcode:z.string().trim().max(80).nullish(),
  unit:z.string().trim().min(1).max(24).optional(),
  taxCode:z.string().trim().max(32).nullish(),
  priceMinor:z.number().int().nonnegative().safe(),
  costMinor:z.number().int().nonnegative().safe().optional(),
  taxRateBps:z.number().int().min(0).max(10000).optional(),
  taxMode:z.enum(['exclusive','inclusive']).optional(),
  trackStock:z.boolean().optional(),
  initialStock:z.number().int().min(0).max(1000000).default(0),
  stockProvided:z.boolean().optional(),
  lowStockThreshold:z.number().int().min(0).max(1000000).optional()
 });
 const flatRowSchema=importVariantSchema.extend({
  name:z.string().trim().min(1).max(180),
  category:z.string().trim().max(100).optional(),
  brand:z.string().trim().max(120).optional(),
  description:z.string().trim().max(1000).optional(),
  status:z.enum(['active','archived']).optional()
 });
 const structuredProductSchema=z.object({
  name:z.string().trim().min(1).max(180),
  category:z.string().trim().max(100).optional(),
  brand:z.string().trim().max(120).optional(),
  description:z.string().trim().max(1000).optional(),
  status:z.enum(['active','archived']).optional(),
  variants:z.array(importVariantSchema).min(1).max(25)
 });
 const schema=z.object({
  dryRun:z.boolean().default(true),
  storeId:id.optional(),
  existingSkuMode:importModes.default('strict'),
  stockMode:stockModes.default('preserve'),
  jobId:id.optional(),batchIndex:z.number().int().min(0).max(199).optional(),
  idempotencyKey:id.optional(),
  rows:z.array(flatRowSchema).min(1).max(50).optional(),
  products:z.array(structuredProductSchema).min(1).max(50).optional()
 }).refine(v=>(v.rows!==undefined)!==(v.products!==undefined),{message:'Provide either rows or products.'});
 const rawBody=await jsonBody(c);
 const body=parseBody(rawBody,schema);
 if(!can(p.role,'catalog:write')||!can(p.role,'inventory:write'))
  fail('FORBIDDEN','Catalog imports require catalog, price and inventory permissions.',403);
 if(body.stockMode!=='preserve'&&!body.storeId)
  fail('STORE_REQUIRED','Select a store for a stock update.',422);
 if(!body.dryRun && body.existingSkuMode==='update' && !body.jobId && !body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Updating catalog data requires a recoverable reference.',422);
 if(body.idempotencyKey&&c.req.header('Idempotency-Key')!==body.idempotencyKey)
  fail('IDEMPOTENCY_REQUIRED','Idempotency-Key header must match body.',422);
 if(body.storeId)await belongsToStore(c,body.storeId);
 // Planned batches are immutable by manifest. A re-upload reconstructs the
 // same hashes and resumes only batches already committed to this D1 job.
 const rawObject=rawBody as {products?:unknown;rows?:unknown};
 const payloadHash=await sha256(JSON.stringify(rawObject.products??rawObject.rows));
 let plannedJob:{id:string;stockMode:string;existingSkuMode:string;storeId:string|null;batchHashesJson:string;totalBatches:number}|null=null;
 let receiptPrior:{responseJson:string}|null=null;
 if(body.jobId){
  if(body.dryRun||body.batchIndex===undefined)
   fail('IMPORT_PLAN_REQUIRED','A planned commit requires an exact batch index.',422);
  plannedJob=await c.env.DB.prepare(`SELECT id,stock_mode AS stockMode,
   existing_sku_mode AS existingSkuMode,store_id AS storeId,
   batch_hashes_json AS batchHashesJson,total_batches AS totalBatches
   FROM catalog_import_jobs WHERE organization_id=? AND id=?`)
   .bind(p.organizationId,body.jobId).first<{id:string;stockMode:string;existingSkuMode:string;storeId:string|null;batchHashesJson:string;totalBatches:number}>();
  if(!plannedJob)fail('IMPORT_NOT_FOUND','The import plan does not exist for this organization.',404);
  const expectedHashes=JSON.parse(plannedJob.batchHashesJson) as string[];
  if(plannedJob.stockMode!==body.stockMode ||
    plannedJob.existingSkuMode!==body.existingSkuMode ||
    (plannedJob.storeId??null)!==(body.storeId??null) ||
    expectedHashes[body.batchIndex]!==payloadHash)
    fail('IMPORT_PLAN_CONFLICT','The requested batch differs from its reviewed import manifest.',409);
  receiptPrior=await c.env.DB.prepare(`SELECT response_json AS responseJson
    FROM catalog_import_batch_receipts WHERE job_id=? AND batch_index=?`)
    .bind(body.jobId,body.batchIndex).first<{responseJson:string}>();
  if(receiptPrior)return c.json(JSON.parse(receiptPrior.responseJson));
 }

 const productsInput=body.products??body.rows!.map(r=>({
  name:r.name,category:r.category,brand:r.brand,description:r.description,status:r.status,
  variants:[{
   variantName:r.variantName??r.name,sku:r.sku,barcode:r.barcode,unit:r.unit,taxCode:r.taxCode,
   priceMinor:r.priceMinor,costMinor:r.costMinor,taxRateBps:r.taxRateBps,taxMode:r.taxMode,
   trackStock:r.trackStock,initialStock:r.initialStock,stockProvided:r.stockProvided,
   lowStockThreshold:r.lowStockThreshold
  }]
 }));
 const allVariantCount=productsInput.reduce((s,pr)=>s+pr.variants.length,0);
 if(allVariantCount>150)fail('VALIDATION_ERROR','Import batch cannot exceed 150 variants per request.',422);

 const hash=body.idempotencyKey&&!body.dryRun?await sha256(JSON.stringify({storeId:body.storeId,existingSkuMode:body.existingSkuMode,stockMode:body.stockMode,products:productsInput})):null;
 if(body.idempotencyKey&&!body.dryRun){
  const prior=await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
   .bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
  if(prior){
   if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Import idempotency key was used for a different request.',409);
   return c.json(JSON.parse(prior.response));
  }
 }

 const [org,quota,count,catRows]=await Promise.all([
  c.env.DB.prepare('SELECT currency,default_tax_rate_bps AS defaultTaxRateBps,tax_inclusive AS taxInclusive FROM organizations WHERE id=?')
   .bind(p.organizationId).first<{currency:string;defaultTaxRateBps:number;taxInclusive:number}>(),
  c.env.DB.prepare('SELECT max_products AS maxProducts FROM plan_entitlements WHERE organization_id=?')
   .bind(p.organizationId).first<{maxProducts:number}>(),
  c.env.DB.prepare('SELECT COUNT(*) AS used FROM products WHERE organization_id=?')
   .bind(p.organizationId).first<{used:number}>(),
  c.env.DB.prepare('SELECT id,name FROM categories WHERE organization_id=?').bind(p.organizationId).all<{id:string;name:string}>()
 ]);

 const repeated=new Set<string>();
 const errors:{index:number;code:string;message:string}[]=[];
 const flatCheck:{index:number;sku:string;skuLower:string}[]=[];
 let flatIdx=0;
 for(const prod of productsInput){
  for(const v of prod.variants){
   const skuLower=v.sku.toLowerCase();
   if(repeated.has(skuLower))errors.push({index:flatIdx,code:'DUPLICATE_SKU',message:`Repeated SKU within import batch (${v.sku}).`});
   repeated.add(skuLower);
   flatCheck.push({index:flatIdx,sku:v.sku,skuLower});
   flatIdx+=1;
  }
 }
 const uniqueLowerSkus=[...new Set(flatCheck.map(x=>x.skuLower))];
 const marks=uniqueLowerSkus.map(()=>'?').join(',');
 const existingRows=uniqueLowerSkus.length
  ?await c.env.DB.prepare(`SELECT id,sku,product_id AS productId,cost_minor AS costMinor FROM variants WHERE organization_id=? AND lower(trim(sku)) IN (${marks})`)
    .bind(p.organizationId,...uniqueLowerSkus).all<{id:string;sku:string;productId:string;costMinor:number}>()
  :{results:[]};
 const existingBySkuLower=new Map(existingRows.results.map(r=>[String(r.sku).toLowerCase(),r]));

 const skipped:{index:number;sku:string;reason:string}[]=[];
 let needsStore=false,newProductsCount=0,iCursor=0;
 const plan=productsInput.map(prod=>{
  const prodStart=iCursor;
  const variantPlans=prod.variants.map(v=>{
   const idx=iCursor++;
   if(v.trackStock===false && v.initialStock>0)
    errors.push({index:idx,code:'UNTRACKED_OPENING_STOCK',message:'Untracked variants cannot receive positive opening stock; enable tracking or set stock to zero.'});
   const match=existingBySkuLower.get(v.sku.toLowerCase());
   if(match){
    if(body.existingSkuMode==='strict'){
     errors.push({index:idx,code:'EXISTING_SKU',message:`SKU already exists (${v.sku}).`});
     return {idx,v,action:'error' as const,match};
    }
    if(body.existingSkuMode==='ignore'){
     skipped.push({index:idx,sku:v.sku,reason:'EXISTING_SKU'});
     return {idx,v,action:'skip' as const,match};
    }
    if((body.stockMode!=='preserve' && (v.stockProvided===true || v.initialStock>0))||v.lowStockThreshold!==undefined)needsStore=true;
    return {idx,v,action:'update' as const,match};
   }
   if(v.initialStock>0||v.lowStockThreshold!==undefined)needsStore=true;
   return {idx,v,action:'create' as const,match:undefined};
  });
  const hasNew=variantPlans.some(vp=>vp.action==='create');
  const matchedParents=new Set(variantPlans.filter(vp=>vp.match).map(vp=>vp.match!.productId));
  if(matchedParents.size>1)
   errors.push({index:prodStart,code:'CROSS_PARENT_SKU',message:'These SKUs belong to different products; split the imported group and review mappings.'});
  const existingParentId=matchedParents.values().next().value as string|undefined;
  if(hasNew&&!existingParentId)newProductsCount+=1;
  return {prodStart,prod,variantPlans,existingParentId};
 });

 // Review scan identities before a batch can mutate catalog or inventory. The
 // database triggers remain the authority if another writer races this preview.
 const codeOwners=new Map<string,{idx:number;variantId:string|undefined}>();
 for(const item of plan){
  for(const vp of item.variantPlans){
   if(vp.action!=='create'&&vp.action!=='update')continue;
   for(const code of [vp.v.sku,vp.v.barcode]){
    if(!code)continue;
    const scanKey=scanCodeKey(code);
    if(!scanKey)continue;
    const prior=codeOwners.get(scanKey);
    if(prior&&prior.idx!==vp.idx){
     errors.push({index:vp.idx,code:'SCAN_CODE_CONFLICT',message:'A SKU or barcode identifies another variant in this import batch.'});
    }else{
     codeOwners.set(scanKey,{idx:vp.idx,variantId:vp.match?.id});
    }
   }
  }
 }
 if(codeOwners.size){
  const codes=await c.env.DB.prepare(`SELECT DISTINCT scan_key AS scanKey,variant_id AS variantId
   FROM variant_scan_codes WHERE organization_id=? AND scan_key IN (SELECT value FROM json_each(?))`)
   .bind(p.organizationId,JSON.stringify([...codeOwners.keys()])).all<{scanKey:string;variantId:string}>();
  for(const code of codes.results){
   const owner=codeOwners.get(code.scanKey);
   if(owner&&owner.variantId!==code.variantId)
    errors.push({index:owner.idx,code:'SCAN_CODE_CONFLICT',message:'A SKU or barcode already identifies another catalog variant.'});
  }
 }

 if(needsStore&&!body.storeId)fail('STORE_REQUIRED','Store is required for opening stock, stock changes or low-stock thresholds.',422);
 const matchedVariants=[...new Set(plan.flatMap(item=>item.variantPlans
  .filter(vp=>vp.action==='update').map(vp=>vp.match!.id)))];
 const balances=new Map<string,{quantity:number;totalCostMinor:number;avgCostMinor:number}>();
 const totalTracked=new Map<string,number>();
 if(body.storeId&&matchedVariants.length){
  const holders=matchedVariants.map(()=>'?').join(',');
  const rows=await c.env.DB.prepare(`SELECT variant_id AS variantId,quantity,
    total_cost_minor AS totalCostMinor,avg_cost_minor AS avgCostMinor FROM stock_balances
    WHERE organization_id=? AND store_id=? AND variant_id IN (${holders})`)
   .bind(p.organizationId,body.storeId,...matchedVariants)
   .all<{variantId:string;quantity:number;totalCostMinor:number;avgCostMinor:number}>();
  for(const row of rows.results)balances.set(row.variantId,row);
 }
 if(matchedVariants.length){
  const placeholders=matchedVariants.map(()=>'?').join(',');
  const rows=await c.env.DB.prepare(`SELECT variant_id AS variantId,SUM(quantity) AS quantity
    FROM stock_balances WHERE organization_id=? AND variant_id IN (${placeholders})
    GROUP BY variant_id`).bind(p.organizationId,...matchedVariants)
    .all<{variantId:string;quantity:number}>();
  for(const row of rows.results)totalTracked.set(row.variantId,Number(row.quantity));
 }
 const stockChanges:{index:number;sku:string;before:number;after:number;delta:number;mode:string}[]=[];
 for(const item of plan){
  for(const vp of item.variantPlans){
   if(vp.action==='update'){
    const old=balances.get(vp.match!.id);
    if(vp.v.trackStock===false && (totalTracked.get(vp.match!.id)??0)>0)
     errors.push({index:vp.idx,code:'TRACKED_STOCK_EXISTS',
      message:'Cannot disable tracked stock while this store has inventory.'});
    const quantityIncluded=vp.v.stockProvided===true || (vp.v.stockProvided!==false && vp.v.initialStock>0);
    if(body.stockMode!=='preserve'&&quantityIncluded){
     const before=old?.quantity??0;
     const delta=body.stockMode==='set'?vp.v.initialStock-before:vp.v.initialStock;
     if(!Number.isSafeInteger(delta))
      errors.push({index:vp.idx,code:'STOCK_OVERFLOW',message:'Stock change exceeds safe integer bounds.'});
     else if(delta!==0)stockChanges.push({index:vp.idx,sku:vp.v.sku,
      before,after:before+delta,delta,mode:body.stockMode});
    }
   }else if(vp.action==='create'&&vp.v.initialStock>0){
    stockChanges.push({index:vp.idx,sku:vp.v.sku,before:0,after:vp.v.initialStock,
      delta:vp.v.initialStock,mode:'opening'});
   }
  }
 }
 if((count?.used??0)+newProductsCount>(quota?.maxProducts??500))
  fail('PLAN_LIMIT','Import exceeds the product limit on this plan.',403);

 // Never allow separate input groups to update the same existing parent with
 // conflicting metadata: that would silently overwrite names/categories.
 const groupedParents=new Set<string>();
 for(const item of plan){
  if(item.existingParentId && item.variantPlans.some(v=>v.action==='update')){
   if(groupedParents.has(item.existingParentId))
    errors.push({index:item.prodStart,code:'DUPLICATE_PARENT',message:'Multiple imported product groups target the same existing product.'});
   groupedParents.add(item.existingParentId);
  }
 }
 const catMap=new Map(catRows.results.map(r=>[r.name.trim().toLowerCase(),r.id]));
 const categoriesCreated:{id:string;name:string}[]=[];
 const resolveCategory=(name?:string):string|null=>{
  const clean=(name??'').trim();
  if(!clean)return null;
  const k=clean.toLowerCase();
  const hit=catMap.get(k);
  if(hit)return hit;
  const newId=apiId();
  catMap.set(k,newId);
  categoriesCreated.push({id:newId,name:clean});
  return newId;
 };
 for(const pItem of plan){
  if(pItem.variantPlans.some(vp=>vp.action==='create'||vp.action==='update'))resolveCategory(pItem.prod.category);
 }

 if(body.dryRun||errors.length>0){
  return c.json(asData({
   dryRun:body.dryRun,valid:errors.length===0,count:flatCheck.length,
   skipped,stockChanges,categoriesCreated:categoriesCreated.map(x=>x.name),errors
  }));
 }

 const ts=now(),stmts:D1PreparedStatement[]=[];
 const defaultTaxBps=Number(org?.defaultTaxRateBps??0),defaultTaxMode=org?.taxInclusive?'inclusive':'exclusive';
 const currency=org?.currency??'INR';
 const batchRef=body.jobId??body.idempotencyKey??apiId();

 for(const cat of categoriesCreated){
  stmts.push(c.env.DB.prepare('INSERT INTO categories(id,organization_id,name) VALUES(?,?,?)').bind(cat.id,p.organizationId,cat.name));
 }

 const created:{productId:string;variantId:string;sku:string}[]=[];
 const updated:{productId:string;variantId:string;sku:string;stockDelta:number}[]=[];
 const updatedProducts=new Set<string>();

 for(const item of plan){
  const {prod,variantPlans,existingParentId}=item;
  const activeVariants=variantPlans.filter(vp=>vp.action==='create'||vp.action==='update');
  if(activeVariants.length===0)continue;
  const categoryId=resolveCategory(prod.category);
  const productId=existingParentId??apiId();

  if(!existingParentId){
   stmts.push(c.env.DB.prepare('INSERT INTO products(id,organization_id,category_id,name,description,brand,status,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(productId,p.organizationId,categoryId,prod.name,prod.description??null,prod.brand??null,prod.status??'active',ts));
  }else if(body.existingSkuMode==='update'&&!updatedProducts.has(productId)){
   updatedProducts.add(productId);
   stmts.push(c.env.DB.prepare(`UPDATE products SET name=?,
    description=COALESCE(?,description),brand=COALESCE(?,brand),category_id=COALESCE(?,category_id),status=COALESCE(?,status)
    WHERE id=? AND organization_id=?`)
    .bind(prod.name,prod.description??null,prod.brand??null,categoryId,prod.status??null,productId,p.organizationId));
  }

  for(const vp of activeVariants){
   const v=vp.v;
   const taxRateBps=v.taxRateBps??defaultTaxBps;
   const taxMode=v.taxMode??defaultTaxMode;
   const unitCost=v.costMinor??0;
   if(vp.action==='create'){
    const variantId=apiId();
    created.push({productId,variantId,sku:v.sku});
    stmts.push(c.env.DB.prepare('INSERT INTO variants(id,organization_id,product_id,sku,barcode,name,unit,tax_code,price_minor,cost_minor,currency,track_stock,tax_rate_bps,tax_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
     .bind(variantId,p.organizationId,productId,v.sku,v.barcode??null,v.variantName??prod.name,v.unit??'pcs',v.taxCode??null,v.priceMinor,unitCost,currency,v.trackStock===false?0:1,taxRateBps,taxMode));
    if(body.storeId&&v.initialStock>0){
     const initCostBig=BigInt(v.initialStock)*BigInt(unitCost);
     if(initCostBig>BigInt(Number.MAX_SAFE_INTEGER))fail('MONEY_OVERFLOW','Opening stock cost exceeds safe integer limit.',422);
     stmts.push(c.env.DB.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .bind(apiId(),p.organizationId,body.storeId,variantId,v.initialStock,'import_opening',batchRef,unitCost,Number(initCostBig),ts));
    }
    if(body.storeId&&v.lowStockThreshold!==undefined){
     stmts.push(c.env.DB.prepare(`INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version,low_stock_threshold)
      VALUES(?,?,?,0,0,?) ON CONFLICT(organization_id,store_id,variant_id) DO UPDATE SET low_stock_threshold=excluded.low_stock_threshold`)
      .bind(p.organizationId,body.storeId,variantId,v.lowStockThreshold));
    }
   }else{
    const match=vp.match!;
    const balance=balances.get(match.id);
    const stockIncluded=v.stockProvided===true || (v.stockProvided!==false && v.initialStock>0);
    const before=Number(balance?.quantity??0);
    const delta=body.stockMode==='preserve'||!stockIncluded?0:
      body.stockMode==='set'?v.initialStock-before:v.initialStock;
    updated.push({productId,variantId:match.id,sku:v.sku,stockDelta:delta});
    // Missing fields are not zeros: an import without Cost/Tax/Unit/Track
    // headers must NOT reset the existing catalog or its stock valuation.
    stmts.push(c.env.DB.prepare(`UPDATE variants SET
     name=COALESCE(?,name),barcode=COALESCE(?,barcode),unit=COALESCE(?,unit),
     tax_code=COALESCE(?,tax_code),price_minor=?,cost_minor=COALESCE(?,cost_minor),
     track_stock=COALESCE(?,track_stock),tax_rate_bps=COALESCE(?,tax_rate_bps),
     tax_mode=COALESCE(?,tax_mode)
     WHERE id=? AND organization_id=?`)
     .bind(v.variantName??null,v.barcode??null,v.unit??null,v.taxCode??null,
      v.priceMinor,v.costMinor??null,v.trackStock===undefined?null:(v.trackStock?1:0),
      v.taxRateBps??null,v.taxMode??null,match.id,p.organizationId));
    // An absolute reconciliation of unchanged quantity still requires
    // a SQL-atomic snapshot check: otherwise a sale racing after the
    // pre-read can silently invalidate an apparently no-op "set".
    if(body.storeId&&(delta!==0||(body.stockMode==='set'&&stockIncluded))){
     let unitCostMinor=0,costDeltaMinor=0;
     if(delta>0){
      // With no CSV cost column, use existing weighted average; do not
      // retroactively rewrite historical COGS or introduce phantom costs.
      unitCostMinor=v.costMinor??(balance?.avgCostMinor??match.costMinor);
      const cost=BigInt(delta)*BigInt(unitCostMinor);
      if(cost>BigInt(Number.MAX_SAFE_INTEGER) ||
         BigInt(balance?.totalCostMinor??0)+cost>BigInt(Number.MAX_SAFE_INTEGER))
       fail('MONEY_OVERFLOW','Imported stock asset exceeds safe integer range.',422);
      costDeltaMinor=Number(cost);
     }else if(delta<0){
      const out=allocateCogsOutflow(before,Number(balance?.totalCostMinor??0),-delta,
       Number(balance?.avgCostMinor??match.costMinor));
      unitCostMinor=out.unitCostMinor;
      costDeltaMinor=-out.totalCostMinor;
     }
     const reason=body.stockMode==='set'?'import_set':'import_restock';
     stmts.push(c.env.DB.prepare(`INSERT INTO stock_movements
       (id,organization_id,store_id,variant_id,delta,reason,reference_id,
        unit_cost_minor,cost_delta_minor,import_expected_quantity,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(apiId(),p.organizationId,body.storeId,match.id,delta,reason,batchRef,
       unitCostMinor,costDeltaMinor,body.stockMode==='set'?before:null,ts));
    }
    if(body.storeId&&v.lowStockThreshold!==undefined){
     stmts.push(c.env.DB.prepare(`INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version,low_stock_threshold)
      VALUES(?,?,?,0,0,?) ON CONFLICT(organization_id,store_id,variant_id) DO UPDATE SET low_stock_threshold=excluded.low_stock_threshold`)
      .bind(p.organizationId,body.storeId,match.id,v.lowStockThreshold));
    }
   }
  }
 }

 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,detail_json,created_at) VALUES(?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'catalog.imported',JSON.stringify({created:created.length,updated:updated.length,skipped:skipped.length,categoriesCreated:categoriesCreated.length,mode:body.existingSkuMode,stockMode:body.stockMode,jobId:body.jobId??null,batchIndex:body.batchIndex??null}),ts));
 const response=asData({dryRun:false,valid:true,created,updated,skipped,stockChanges,categoriesCreated:categoriesCreated.map(x=>x.name),errors:[]});
 if(plannedJob && body.jobId && body.batchIndex!==undefined){
  // UNIQUE(job_id,batch_index) is the exactly-once commit boundary. The
  // receipt, product writes, valuation movements and counter commit together.
  stmts.push(c.env.DB.prepare(`INSERT INTO catalog_import_batch_receipts
    (job_id,batch_index,payload_hash,response_json,applied_at) VALUES(?,?,?,?,?)`)
    .bind(body.jobId,body.batchIndex,payloadHash,JSON.stringify(response),ts));
  stmts.push(c.env.DB.prepare(`UPDATE catalog_import_jobs SET
    applied_batches=applied_batches+1,updated_at=?,
    completed_at=CASE WHEN applied_batches+1=total_batches THEN ? ELSE NULL END
    WHERE organization_id=? AND id=?`).bind(ts,ts,p.organizationId,body.jobId));
 }
 if(body.idempotencyKey&&hash){
  stmts.push(c.env.DB.prepare('INSERT INTO idempotency_keys(organization_id,key,request_hash,response,created_at) VALUES(?,?,?,?,?)')
   .bind(p.organizationId,body.idempotencyKey,hash,JSON.stringify(response),ts));
 }
 try{await c.env.DB.batch(stmts);}catch(err){
  if(body.idempotencyKey&&hash){
   const again=await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
    .bind(p.organizationId,body.idempotencyKey).first<{hash:string;response:string}>();
   if(again){if(again.hash===hash)return c.json(JSON.parse(again.response));fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Import idempotency key conflict.',409);}
  }
  if(plannedJob && body.jobId && body.batchIndex!==undefined){
   const committed=await c.env.DB.prepare(`SELECT response_json AS responseJson
    FROM catalog_import_batch_receipts WHERE job_id=? AND batch_index=?`)
    .bind(body.jobId,body.batchIndex).first<{responseJson:string}>();
   if(committed)return c.json(JSON.parse(committed.responseJson));
  }
  sqlError(err);
 }
 return c.json(response,201);
});

export default catalog;

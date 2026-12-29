import {Hono} from 'hono';
import type {ShopConfig,ShopProduct,ShopStockState} from '@storefront/contracts';
import type {AppEnv,ApiContext} from './types';
import {asData,fail,pageLimit} from './types';
import {bestSellerIds} from './shop-best-sellers';
import {FROM_PRICE,filterSql,noFilters,parseShopFilters,shopFacets,type ShopFilters} from './shop-filters';
import {shopBindingEnforced,shopOrganizationId} from './shop-binding';
export const shopPublic=new Hono<AppEnv>();
const CATALOG_CACHE='public, max-age=60, stale-while-revalidate=300';
export type ShopSettingsRow={enabled:number;storeId:string;deliveryFeeMinor:number;freeDeliveryOverMinor:number|null;pickupEnabled:number;
 codEnabled:number;upiId:string|null;upiPayee:string|null;heroTitle:string;heroTagline:string;contactText:string;policyText:string;lowStockThreshold:number};
// The enabled shop row of the organization the shop is bound to is the only source of organization and store; request input is never
// consulted, and another organization's enabled row is never served (see shop-binding.ts).
export async function resolveShop(c:ApiContext):Promise<{organizationId:string;storeId:string;settings:ShopSettingsRow}>{
 const bound=shopBindingEnforced(c)?await shopOrganizationId(c):undefined;
 if(bound===null)fail('SHOP_DISABLED','The online shop is not open.',404);
 const row=await c.env.DB.prepare(`SELECT organization_id AS organizationId,enabled,store_id AS storeId,delivery_fee_minor AS deliveryFeeMinor,
  free_delivery_over_minor AS freeDeliveryOverMinor,pickup_enabled AS pickupEnabled,cod_enabled AS codEnabled,upi_id AS upiId,upi_payee AS upiPayee,
  hero_title AS heroTitle,hero_tagline AS heroTagline,contact_text AS contactText,policy_text AS policyText,low_stock_threshold AS lowStockThreshold FROM shop_settings WHERE enabled=1 AND (?1 IS NULL OR organization_id=?1) LIMIT 1`)
  .bind(bound??null).first<ShopSettingsRow&{organizationId:string}>();
 if(!row)fail('SHOP_DISABLED','The online shop is not open.',404);
 const {organizationId,...settings}=row!;
 return {organizationId,storeId:settings.storeId,settings};
}
// "In stock" as a filter repeats these two rules in SQL (BUYABLE in shop-filters.ts): keep them in step.
export type SellableRow={trackingMode:string;batchTracking:number;isBundle:number;measurementMode:string;quantityScale:number};
export const sellableVariant=(row:SellableRow):boolean=>
 row.trackingMode==='none'&&row.batchTracking===0&&row.isBundle===0&&row.measurementMode==='unit'&&row.quantityScale===1;
export function stockState(trackStock:boolean,onHand:number,lowThreshold:number):ShopStockState{
 if(!trackStock)return 'in_stock';
 if(onHand<=0)return 'out';
 return onHand<=lowThreshold?'low':'in_stock';
}
const publicCache=(c:ApiContext)=>c.header('Cache-Control',CATALOG_CACHE);
type ProductRow={id:string;name:string;description:string|null;categoryId:string|null;imageId:string|null;featured:number};
type VariantRow=SellableRow&{id:string;productId:string;name:string;priceMinor:number;taxMode:'inclusive'|'exclusive';taxRateBps:number;trackStock:number;onHand:number};
async function loadProducts(c:ApiContext,shop:Awaited<ReturnType<typeof resolveShop>>,opts:{id?:string;ids?:string[];filters?:ShopFilters;sort?:string;limit:number;offset:number}){
 // ORDER BY comes from this fixed allow-list, never from request text.
 const orderBy=opts.sort==='price_asc'?FROM_PRICE+',p.name,p.id':opts.sort==='price_desc'?FROM_PRICE+' DESC,p.name,p.id':opts.sort==='new'?'p.created_at DESC,p.name,p.id':'COALESCE(p.shop_sort,2147483647),p.name,p.id';
 const ids=opts.ids?JSON.stringify(opts.ids):null;
 const {where,args}=filterSql(opts.filters??noFilters,shop);
 const rows=await c.env.DB.prepare(`SELECT p.id,p.name,NULLIF(p.shop_description,'') AS description,p.category_id AS categoryId,m.id AS imageId,p.shop_featured AS featured
  FROM products p LEFT JOIN media_assets m ON m.id=p.image_asset_id AND m.organization_id=p.organization_id
  WHERE ${where} AND (?='' OR p.id=?) AND (? IS NULL OR p.id IN (SELECT value FROM json_each(?)))
  ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
  .bind(...args,opts.id??'',opts.id??'',ids,ids,opts.limit+1,opts.offset).all<ProductRow>();
 const page=rows.results.slice(0,opts.limit);
 const variants=new Map<string,VariantRow[]>();
 if(page.length){
  // One JSON array, not one bound variable per product: D1 allows 100 bound variables a statement and a page can hold 100 products.
  const vr=await c.env.DB.prepare(`SELECT v.id,v.product_id AS productId,v.name,v.price_minor AS priceMinor,v.tax_mode AS taxMode,v.tax_rate_bps AS taxRateBps,v.track_stock AS trackStock,
   v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,v.is_bundle AS isBundle,v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,
   COALESCE((SELECT SUM(sb.quantity) FROM stock_balances sb WHERE sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id),0) AS onHand
   FROM variants v WHERE v.organization_id=? AND v.product_id IN (SELECT value FROM json_each(?)) ORDER BY v.price_minor,v.name,v.id`)
   .bind(shop.storeId,shop.organizationId,JSON.stringify(page.map(p=>p.id))).all<VariantRow>();
  for(const v of vr.results)variants.set(v.productId,[...(variants.get(v.productId)??[]),v]);
 }
 const org=await c.env.DB.prepare('SELECT currency FROM organizations WHERE id=?').bind(shop.organizationId).first<{currency:string}>();
 const currency=org?.currency??'INR';
 const products:ShopProduct[]=page.map(p=>{
  const vs=(variants.get(p.id)??[]).map(v=>({id:v.id,name:v.name,priceMinor:v.priceMinor,taxMode:v.taxMode,taxRateBps:v.taxRateBps,
   stock:stockState(v.trackStock===1,v.onHand,shop.settings.lowStockThreshold),sellable:sellableVariant(v)}));
  return {id:p.id,name:p.name,description:p.description,categoryId:p.categoryId,
   imageUrl:p.imageId?'/api/v1/shop/media/'+p.imageId:null,currency,
   fromPriceMinor:vs.reduce((min,v)=>Math.min(min,v.priceMinor),vs[0]?.priceMinor??0),featured:p.featured===1,variants:vs};
 });
 return {products,hasMore:rows.results.length>opts.limit};
}
shopPublic.get('/shop/config',async c=>{
 const shop=await resolveShop(c);
 const org=await c.env.DB.prepare('SELECT name,currency FROM organizations WHERE id=?').bind(shop.organizationId).first<{name:string;currency:string}>();
 const s=shop.settings;
 const data:ShopConfig={name:org?.name??'',currency:org?.currency??'INR',deliveryFeeMinor:s.deliveryFeeMinor,freeDeliveryOverMinor:s.freeDeliveryOverMinor,
  pickupEnabled:s.pickupEnabled===1,codEnabled:s.codEnabled===1,upiEnabled:!!s.upiId,heroTitle:s.heroTitle,heroTagline:s.heroTagline,contactText:s.contactText,policyText:s.policyText};
 publicCache(c);
 return c.json(asData(data));
});
shopPublic.get('/shop/categories',async c=>{
 const shop=await resolveShop(c);
 const rows=await c.env.DB.prepare(`SELECT cat.id,cat.name FROM categories cat WHERE cat.organization_id=? AND EXISTS(
  SELECT 1 FROM products p WHERE p.category_id=cat.id AND p.organization_id=cat.organization_id AND p.status='active' AND p.shop_visible=1) ORDER BY cat.name`)
  .bind(shop.organizationId).all<{id:string;name:string}>();
 publicCache(c);
 return c.json(asData(rows.results));
});
shopPublic.get('/shop/products',async c=>{
 const shop=await resolveShop(c);
 const limit=pageLimit(c.req.query('limit')),offset=Math.max(0,Number.parseInt(c.req.query('cursor')??'0',10)||0);
 const {products,hasMore}=await loadProducts(c,shop,{filters:parseShopFilters(name=>c.req.query(name)),sort:c.req.query('sort'),limit,offset});
 publicCache(c);
 return c.json({data:products,page:{cursor:hasMore?String(offset+limit):null}});
});
shopPublic.get('/shop/facets',async c=>{
 const shop=await resolveShop(c);
 const data=await shopFacets(c.env.DB,parseShopFilters(name=>c.req.query(name)),shop);
 publicCache(c);
 return c.json(asData(data));
});
// Only the order is published, never how many were sold.
shopPublic.get('/shop/best-sellers',async c=>{
 const shop=await resolveShop(c),ids=await bestSellerIds(c,shop.organizationId);
 const {products}=ids.length?await loadProducts(c,shop,{ids,limit:ids.length,offset:0}):{products:[]};
 const rank=new Map(ids.map((id,i)=>[id,i]));
 publicCache(c);
 return c.json(asData(products.sort((a,b)=>rank.get(a.id)!-rank.get(b.id)!).slice(0,8)));
});
shopPublic.get('/shop/products/:id',async c=>{
 const shop=await resolveShop(c);
 const {products}=await loadProducts(c,shop,{id:c.req.param('id').slice(0,64),limit:1,offset:0});
 if(!products[0])fail('NOT_FOUND','Product not found.',404);
 publicCache(c);
 return c.json(asData(products[0]));
});
// Serves only images referenced by a product that is currently visible in the shop.
shopPublic.get('/shop/media/:id',async c=>{
 const shop=await resolveShop(c);
 const row=await c.env.DB.prepare(`SELECT m.object_key AS objectKey,m.content_type AS contentType FROM media_assets m
  WHERE m.id=? AND m.organization_id=? AND EXISTS(SELECT 1 FROM products p WHERE p.image_asset_id=m.id AND p.organization_id=m.organization_id
  AND p.status='active' AND p.shop_visible=1)`).bind(c.req.param('id'),shop.organizationId).first<{objectKey:string;contentType:string}>();
 if(!row||!c.env.MEDIA)fail('NOT_FOUND','Image not found.',404);
 const file=await c.env.MEDIA!.get(row!.objectKey);
 if(!file)fail('NOT_FOUND','Image not found.',404);
 return new Response(file!.body,{headers:{'Content-Type':row!.contentType,'Cache-Control':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff'}});
});

import type {ShopFacets} from '@storefront/contracts';
// The shopper's catalogue filters: read from the query string and turned into SQL. Values are always bound, never written into the text.
export type ShopFilters={q:string;category:string;minPrice:number|null;maxPrice:number|null;inStock:boolean;featured:boolean};
const price=(raw:string|undefined)=>{
 const n=raw&&/^\d{1,15}$/.test(raw)?Number(raw):null;
 return n!==null&&Number.isSafeInteger(n)?n:null;
};
/** Shared links get edited and truncated, so an unreadable value is ignored rather than refused, and a reversed range is swapped. */
export function parseShopFilters(query:(name:string)=>string|undefined):ShopFilters{
 let minPrice=price(query('minPrice')),maxPrice=price(query('maxPrice'));
 if(minPrice!==null&&maxPrice!==null&&minPrice>maxPrice)[minPrice,maxPrice]=[maxPrice,minPrice];
 return {q:(query('q')??'').slice(0,80).trim(),category:(query('category')??'').slice(0,64),minPrice,maxPrice,
  inStock:query('inStock')==='1',featured:query('featured')==='1'};
}
export const noFilters:ShopFilters={q:'',category:'',minPrice:null,maxPrice:null,inStock:false,featured:false};
/** The price printed on the card: the cheapest variant. */
export const FROM_PRICE='(SELECT MIN(v.price_minor) FROM variants v WHERE v.product_id=p.id AND v.organization_id=p.organization_id)';
// "In stock" is the SQL form of sellableVariant() plus stockState()!=='out' in shop-public.ts: keep them in step. Takes one argument, the store id.
const BUYABLE=`EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.organization_id=p.organization_id
 AND v.tracking_mode='none' AND v.batch_tracking=0 AND v.is_bundle=0 AND v.measurement_mode='unit' AND v.quantity_scale=1
 AND (v.track_stock=0 OR COALESCE((SELECT SUM(sb.quantity) FROM stock_balances sb WHERE sb.organization_id=v.organization_id AND sb.store_id=? AND sb.variant_id=v.id),0)>0))`;
type Sql={where:string;args:(string|number)[]};
type Shop={organizationId:string;storeId:string};
/** Products a shopper may see at all, narrowed by the search words. */
function visibleSql(q:string,shop:Shop):Sql{
 const like='%'+q.replaceAll('\\','\\\\').replaceAll('%','\\%').replaceAll('_','\\_')+'%';
 return {where:`p.organization_id=? AND p.status='active' AND p.shop_visible=1
  AND EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.organization_id=p.organization_id)
  AND (?='' OR p.name LIKE ? ESCAPE '\\')`,args:[shop.organizationId,q,like]};
}
export function filterSql(f:ShopFilters,shop:Shop):Sql{
 const {where,args}=visibleSql(f.q,shop),parts=[where];
 if(f.category){parts.push('p.category_id=?');args.push(f.category);}
 if(f.minPrice!==null){parts.push(FROM_PRICE+'>=?');args.push(f.minPrice);}
 if(f.maxPrice!==null){parts.push(FROM_PRICE+'<=?');args.push(f.maxPrice);}
 if(f.featured)parts.push('p.shop_featured=1');
 if(f.inStock){parts.push(BUYABLE);args.push(shop.storeId);}
 return {where:parts.join(' AND '),args};
}
type Group={categoryId:string|null;total:number;low:number|null;high:number|null;inStock:number;featured:number};
/** How many products each filter choice would show with the other filters unchanged. One grouped scan; the category filter is applied last.
 * MATERIALIZED keeps the price and stock lookups to one per product; inlined, they would repeat for every column that uses them. */
export async function shopFacets(db:D1Database,f:ShopFilters,shop:Shop):Promise<ShopFacets>{
 const {where,args}=visibleSql(f.q,shop);
 const rows=(await db.prepare(`WITH base AS MATERIALIZED (SELECT p.category_id AS categoryId,p.shop_featured AS feat,${FROM_PRICE} AS price,${BUYABLE} AS buyable FROM products p WHERE ${where}),
  flagged AS (SELECT *,(price BETWEEN ? AND ?) AS okPrice,(?=0 OR buyable) AS okStock,(?=0 OR feat) AS okFeatured FROM base)
  SELECT categoryId,SUM(okPrice AND okStock AND okFeatured) AS total,MIN(CASE WHEN okStock AND okFeatured THEN price END) AS low,
  MAX(CASE WHEN okStock AND okFeatured THEN price END) AS high,SUM(okPrice AND okFeatured AND buyable) AS inStock,
  SUM(okPrice AND okStock AND feat) AS featured FROM flagged GROUP BY categoryId`)
  .bind(shop.storeId,...args,f.minPrice??0,f.maxPrice??Number.MAX_SAFE_INTEGER,f.inStock?1:0,f.featured?1:0).all<Group>()).results;
 const chosen=f.category?rows.filter(r=>r.categoryId===f.category):rows;
 const sum=(key:'total'|'inStock'|'featured')=>chosen.reduce((n,r)=>n+r[key],0);
 const lows=chosen.flatMap(r=>r.low??[]),highs=chosen.flatMap(r=>r.high??[]);
 return {total:sum('total'),priceMinMinor:lows.length?Math.min(...lows):0,priceMaxMinor:highs.length?Math.max(...highs):0,
  inStock:sum('inStock'),featured:sum('featured'),
  categories:rows.flatMap(r=>r.categoryId?[{id:r.categoryId,count:r.total}]:[])};
}

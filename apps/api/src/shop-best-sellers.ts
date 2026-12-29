import type {ApiContext} from './types';
import {now} from './types';
const WINDOW_SECONDS=90*86400,KEEP=24,CACHE_SECONDS=600;
/**
 * Product ids by units sold (register and online, less returns) over the last 90 days, best first. The ids alone are cached: this scans
 * the window's sales and would otherwise run on every home page view, while price and visibility are always read fresh by the caller.
 */
export async function bestSellerIds(c:ApiContext,organizationId:string):Promise<string[]>{
 const cache=(globalThis as {caches?:{default:Cache}}).caches?.default,key='https://shop-cache.internal/best-sellers/'+encodeURIComponent(organizationId);
 const hit=await cache?.match(key);
 if(hit)return hit.json<string[]>();
 // Only shop products are ranked, or in-store ranges that sell more would fill every place. More than are shown, so products hidden since can drop out without leaving gaps. Weighed goods are sold in grams, not units, so they are left out.
 const rows=await c.env.DB.prepare(`SELECT v.product_id AS id,SUM(oi.quantity-COALESCE(rq.quantity,0)) AS units
  FROM orders o JOIN order_items oi ON oi.order_id=o.id LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id
  JOIN variants v ON v.id=oi.variant_id AND v.organization_id=o.organization_id
  JOIN products p ON p.id=v.product_id AND p.organization_id=o.organization_id AND p.status='active' AND p.shop_visible=1
  WHERE o.organization_id=? AND o.created_at>=? AND o.status IN ('completed','partially_returned','returned') AND v.measurement_mode='unit'
  GROUP BY v.product_id HAVING units>0 ORDER BY units DESC,v.product_id LIMIT ?`).bind(organizationId,now()-WINDOW_SECONDS,KEEP).all<{id:string}>();
 const ids=rows.results.map(r=>r.id);
 if(cache)c.executionCtx.waitUntil(cache.put(key,Response.json(ids,{headers:{'Cache-Control':'max-age='+CACHE_SECONDS}})));
 return ids;
}

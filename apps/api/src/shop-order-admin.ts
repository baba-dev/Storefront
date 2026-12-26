import {Hono} from 'hono';
import {shopOrderCancelInputSchema,shopOrderStatusInputSchema,shopOrderStatusValueSchema,type ShopOrderStatusValue} from '@storefront/contracts';
import type {ApiContext,AppEnv} from './types';
import {apiId,asData,fail,jsonBody,now,pageLimit,parseBody,requirePermission} from './types';
// Merchant side of shop orders: the queue, status changes and cancel. Payment confirmation lives with the conversion to a sale.
export const shopOrderAdmin=new Hono<AppEnv>();
type OrderRow={id:string;code:string;status:ShopOrderStatusValue;paymentState:string;paymentPreference:string;fulfilment:'delivery'|'pickup';
 customerName:string;customerPhone:string;customerEmail:string|null;addressJson:string|null;currency:string;subtotalMinor:number;
 deliveryFeeMinor:number;totalMinor:number;orderId:string|null;createdAt:number;updatedAt:number};
const COLUMNS=`id,code,status,payment_state AS paymentState,payment_preference AS paymentPreference,fulfilment,customer_name AS customerName,
 customer_phone AS customerPhone,customer_email AS customerEmail,address_json AS addressJson,currency,subtotal_minor AS subtotalMinor,
 delivery_fee_minor AS deliveryFeeMinor,total_minor AS totalMinor,order_id AS orderId,created_at AS createdAt,updated_at AS updatedAt`;
function present({addressJson,...r}:OrderRow){return {...r,address:addressJson?JSON.parse(addressJson) as unknown:null};}
async function load(c:ApiContext,organizationId:string,id:string){
 return c.env.DB.prepare(`SELECT ${COLUMNS} FROM shop_orders WHERE organization_id=? AND id=?`).bind(organizationId,id).first<OrderRow>();
}
async function detail(c:ApiContext,organizationId:string,id:string){
 const row=await load(c,organizationId,id);
 if(!row)return fail('NOT_FOUND','Order not found.',404);
 const items=await c.env.DB.prepare(`SELECT id,variant_id AS variantId,name_snapshot AS name,sku_snapshot AS sku,quantity,unit_price_minor AS unitPriceMinor,
  line_total_minor AS lineTotalMinor FROM shop_order_items WHERE shop_order_id=? ORDER BY rowid`).bind(id).all();
 return {...present(row),items:items.results};
}
shopOrderAdmin.get('/shop-orders',async c=>{
 const p=requirePermission(c,'shop:manage'),limit=pageLimit(c.req.query('limit'));
 const raw=c.req.query('status'),status=raw===undefined||raw===''?null:shopOrderStatusValueSchema.safeParse(raw);
 if(status&&!status.success)fail('VALIDATION_ERROR','Unknown status.',422);
 // Newest first. The cursor is the last row returned: "<created_at>:<id>".
 const [cAt,cId]=(c.req.query('cursor')??'').split(/:(.*)/s),after=cId===undefined?null:Number(cAt);
 if(cId!==undefined&&!Number.isSafeInteger(after))fail('VALIDATION_ERROR','Invalid cursor.',422);
 const {results}=await c.env.DB.prepare(`SELECT ${COLUMNS} FROM shop_orders WHERE organization_id=?
  AND (? IS NULL OR status=?) AND (? IS NULL OR created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?`)
  .bind(p.organizationId,status?.data??null,status?.data??null,after,after,after,cId??'',limit+1).all<OrderRow>();
 const page=results.slice(0,limit),last=page[page.length-1];
 return c.json({data:page.map(present),page:{cursor:results.length>limit&&last?last.createdAt+':'+last.id:null}});
});
shopOrderAdmin.get('/shop-orders/:id',async c=>{
 const p=requirePermission(c,'shop:manage');
 return c.json(asData(await detail(c,p.organizationId,c.req.param('id'))));
});
const FORWARD:Record<string,Partial<Record<'delivery'|'pickup',ShopOrderStatusValue>>>={
 new:{delivery:'confirmed',pickup:'confirmed'},confirmed:{delivery:'packed',pickup:'packed'},
 packed:{delivery:'shipped',pickup:'ready'},shipped:{delivery:'completed'},ready:{pickup:'completed'}};
shopOrderAdmin.post('/shop-orders/:id/status',async c=>{
 const p=requirePermission(c,'shop:manage'),body=parseBody(await jsonBody(c),shopOrderStatusInputSchema),id=c.req.param('id');
 const order=await load(c,p.organizationId,id);
 if(!order)return fail('NOT_FOUND','Order not found.',404);
 const invalid=()=>fail('INVALID_STATUS_TRANSITION','That status change is not allowed for this order.',409);
 if(FORWARD[order.status]?.[order.fulfilment]!==body.status)invalid();
 const ts=now();
 // The update only applies from the status we validated against; the audit row is written only if it did.
 const [moved]=await c.env.DB.batch([
  c.env.DB.prepare('UPDATE shop_orders SET status=?,updated_at=? WHERE id=? AND organization_id=? AND status=?').bind(body.status,ts,id,p.organizationId,order.status),
  c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
   SELECT ?,?,?,?,?,?,? WHERE changes()>0`)
   .bind(apiId(),p.organizationId,p.userId,'shop.order_status',id,JSON.stringify({code:order.code,from:order.status,to:body.status}),ts)]);
 if(!moved?.meta.changes)invalid();
 return c.json(asData(await detail(c,p.organizationId,id)));
});
shopOrderAdmin.post('/shop-orders/:id/cancel',async c=>{
 const p=requirePermission(c,'shop:manage'),body=parseBody(await jsonBody(c),shopOrderCancelInputSchema),id=c.req.param('id');
 const order=await load(c,p.organizationId,id);
 if(!order)return fail('NOT_FOUND','Order not found.',404);
 if(order.status==='cancelled')return c.json(asData(await detail(c,p.organizationId,id)));
 if(order.paymentState!=='awaiting'||order.orderId)fail('ALREADY_PAID','Payment is already confirmed. Use the returns flow instead.',409);
 const ts=now();
 // changes() chains each statement to the one before it: only the request whose update actually cancelled the order writes the
 // audit row, and only then the releases. A concurrent or repeated cancel changes nothing. The release restores the exact cost the reserve took.
 const [moved]=await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE shop_orders SET status='cancelled',updated_at=? WHERE id=? AND organization_id=? AND status<>'cancelled'
   AND payment_state='awaiting' AND order_id IS NULL`).bind(ts,id,p.organizationId),
  c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
   SELECT ?,?,?,?,?,?,? WHERE changes()>0`)
   .bind(apiId(),p.organizationId,p.userId,'shop.order_cancelled',id,JSON.stringify({code:order.code,from:order.status,reason:body.reason}),ts),
  c.env.DB.prepare(`INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at)
   SELECT lower(hex(randomblob(16))),r.organization_id,r.store_id,r.variant_id,-r.delta,'shop_release',r.reference_id,r.unit_cost_minor,-r.cost_delta_minor,?
   FROM stock_movements r WHERE changes()>0 AND r.organization_id=? AND r.reason='shop_reserve' AND r.reference_id=?`).bind(ts,p.organizationId,id)]);
 if(!moved?.meta.changes){
  const now_=await load(c,p.organizationId,id);
  if(now_?.status!=='cancelled')fail('ALREADY_PAID','Payment is already confirmed. Use the returns flow instead.',409);
 }
 return c.json(asData(await detail(c,p.organizationId,id)));
});

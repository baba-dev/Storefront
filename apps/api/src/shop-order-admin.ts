import {Hono} from 'hono';
import {shopOrderCancelInputSchema,shopOrderConfirmPaymentInputSchema,shopOrderStatusInputSchema,shopOrderStatusValueSchema,type ShopOrderStatusValue} from '@storefront/contracts';
import {fiscalYearCode,normalizeStoreCode} from '@storefront/domain';
import type {ApiContext,AppEnv} from './types';
import {apiId,asData,fail,jsonBody,now,pageLimit,parseBody,requirePermission,sqlError} from './types';
import {sha256} from './security';
import {noticeOrderUpdate} from './shop-notify';
import {orderItemStatement,orderNumberStatement,orderPaymentStatement,orderStatement,saleCompletedStatement,type Guard} from './sale-statements';
// Merchant side of shop orders: the queue, status changes, cancel, and payment confirmation, which turns the order into a normal sale.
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
 if(body.status==='shipped'||body.status==='ready')await noticeOrderUpdate(c,{orderId:id,code:order.code,email:order.customerEmail},body.status);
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
 // audit row, and only then the releases. A concurrent or repeated cancel changes nothing. The release restores the exact cost the reserve took, and skips a variant the merchant has since stopped tracking (the database refuses stock movements for those).
 const [moved]=await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE shop_orders SET status='cancelled',updated_at=? WHERE id=? AND organization_id=? AND status<>'cancelled'
   AND payment_state='awaiting' AND order_id IS NULL`).bind(ts,id,p.organizationId),
  c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
   SELECT ?,?,?,?,?,?,? WHERE changes()>0`)
   .bind(apiId(),p.organizationId,p.userId,'shop.order_cancelled',id,JSON.stringify({code:order.code,from:order.status,reason:body.reason}),ts),
  c.env.DB.prepare(`INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at)
   SELECT lower(hex(randomblob(16))),r.organization_id,r.store_id,r.variant_id,-r.delta,'shop_release',r.reference_id,r.unit_cost_minor,-r.cost_delta_minor,?
   FROM stock_movements r WHERE changes()>0 AND r.organization_id=? AND r.reason='shop_reserve' AND r.reference_id=?
   AND EXISTS(SELECT 1 FROM variants v WHERE v.id=r.variant_id AND v.organization_id=r.organization_id AND v.track_stock=1)`).bind(ts,p.organizationId,id)]);
 if(!moved?.meta.changes){
  const now_=await load(c,p.organizationId,id);
  if(now_?.status!=='cancelled')fail('ALREADY_PAID','Payment is already confirmed. Use the returns flow instead.',409);
 }else await noticeOrderUpdate(c,{orderId:id,code:order.code,email:order.customerEmail},'cancelled');
 return c.json(asData(await detail(c,p.organizationId,id)));
});

type PaidLine={variantId:string;name:string;sku:string|null;quantity:number;unitPriceMinor:number;totalMinor:number;taxMode:'exclusive'|'inclusive';
 taxableMinor:number;taxMinor:number;priceBasisQuantity:number;unit:string;unitCostMinor:number;cogsTotalMinor:number};
/** The sale is built from what was fixed at placement, never from today's catalogue. A tracked line costs what its reservation took from stock. */
async function paidLines(c:ApiContext,organizationId:string,id:string):Promise<PaidLine[]>{
 const {results}=await c.env.DB.prepare(`SELECT i.variant_id AS variantId,i.name_snapshot AS name,i.sku_snapshot AS sku,i.quantity,i.unit_price_minor AS unitPriceMinor,
  i.line_total_minor AS totalMinor,i.tax_mode AS taxMode,i.taxable_minor AS taxableMinor,i.tax_minor AS taxMinor,i.price_basis_quantity AS priceBasisQuantity,i.unit,
  COALESCE(r.unit_cost_minor,i.untracked_unit_cost_minor,0) AS unitCostMinor,COALESCE(-r.cost_delta_minor,i.untracked_cogs_minor,0) AS cogsTotalMinor
  FROM shop_order_items i JOIN shop_orders o ON o.id=i.shop_order_id AND o.organization_id=?
  LEFT JOIN stock_movements r ON r.organization_id=o.organization_id AND r.reason='shop_reserve' AND r.reference_id=o.id AND r.variant_id=i.variant_id
  WHERE i.shop_order_id=? ORDER BY i.rowid`).bind(organizationId,id).all<PaidLine>();
 return results;
}
shopOrderAdmin.post('/shop-orders/:id/confirm-payment',async c=>{
 const p=requirePermission(c,'shop:manage'),body=parseBody(await jsonBody(c),shopOrderConfirmPaymentInputSchema),id=c.req.param('id'),db=c.env.DB;
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Idempotency-Key header must match request body.',422);
 const reference=body.reference||null,hash=await sha256(JSON.stringify({id,method:body.method,reference}));
 // Shares idempotency_keys with the register and the shop under its own prefix.
 const key='shop-confirm:'+body.idempotencyKey;
 /** Whether this very request already confirmed the order. */
 const accepted=async()=>{
  const prior=await db.prepare('SELECT request_hash AS hash FROM idempotency_keys WHERE organization_id=? AND key=?').bind(p.organizationId,key).first<{hash:string}>();
  if(prior&&prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','The idempotency key was used for another request.',409);
  return prior!==null;
 };
 // A second confirmation under a new key is refused rather than answered with the first sale: its method and reference
 // would be dropped silently. `details` names the sale that exists.
 const payable=async()=>{
  const order=await load(c,p.organizationId,id);
  if(!order)return fail('NOT_FOUND','Order not found.',404);
  if(order.status==='cancelled')fail('ORDER_CANCELLED','This order was cancelled. Payment cannot be confirmed.',409);
  if(order.paymentState!=='awaiting'||order.orderId)fail('ALREADY_PAID','Payment is already confirmed for this order.',409,order.orderId?[order.orderId]:[]);
  return order;
 };
 const done=async(status:200|201)=>c.json(asData(await detail(c,p.organizationId,id)),status);
 if(await accepted())return done(200);
 const order=await payable(),ts=now(),saleId=apiId();
 const [lines,place]=await Promise.all([paidLines(c,p.organizationId,id),
  db.prepare(`SELECT s.id AS storeId,s.name,s.code,s.timezone,g.fiscal_year_start_month AS startMonth FROM shop_orders o JOIN stores s ON s.id=o.store_id AND s.organization_id=o.organization_id
   JOIN organizations g ON g.id=o.organization_id WHERE o.organization_id=? AND o.id=?`).bind(p.organizationId,id)
   .first<{storeId:string;name:string;code:string|null;timezone:string;startMonth:number}>()]);
 if(!place)return fail('NOT_FOUND','Store not found.',404);
 const fyCode=fiscalYearCode(ts,place.startMonth,place.timezone),sum=(of:(l:PaidLine)=>number)=>lines.reduce((n,l)=>n+of(l),0);
 const sale={id:saleId,organizationId:p.organizationId,storeId:place.storeId,registerSessionId:null,cashierId:p.userId,customerId:null,
  numberPrefix:`${fyCode}-${normalizeStoreCode(place.code,place.name)}-`,fiscalYearCode:fyCode,currency:order.currency,
  // As at the register: price times quantity, so tax is inside it only for tax-inclusive lines.
  subtotalMinor:sum(l=>l.taxMode==='inclusive'?l.totalMinor:l.taxableMinor)+order.deliveryFeeMinor,discountMinor:0,taxMinor:sum(l=>l.taxMinor),
  roundingMinor:0,totalMinor:order.totalMinor,costTotalMinor:sum(l=>l.cogsTotalMinor),overrideActorId:null,createdAt:ts};
 // The first update is the claim; a cancel or another confirmation that won makes it change nothing. changes() then carries that
 // through to the link, and everything after the link needs it, so a lost race writes no row at all. order_id cannot be set by the
 // claim itself: its foreign key is checked per statement and the sale does not exist yet.
 const chained:Guard={sql:'changes()>0',args:[]};
 const linked:Guard={sql:'EXISTS(SELECT 1 FROM shop_orders WHERE id=? AND organization_id=? AND order_id=?)',args:[id,p.organizationId,saleId]};
 const statements=[
  db.prepare(`UPDATE shop_orders SET payment_state='confirmed',status=CASE status WHEN 'new' THEN 'confirmed' ELSE status END,updated_at=?
   WHERE id=? AND organization_id=? AND payment_state='awaiting' AND order_id IS NULL AND status<>'cancelled'`).bind(ts,id,p.organizationId),
  orderNumberStatement(db,sale,chained),
  orderStatement(db,sale,chained),
  db.prepare('UPDATE shop_orders SET order_id=? WHERE id=? AND organization_id=? AND changes()>0').bind(saleId,id,p.organizationId),
  ...lines.map(l=>orderItemStatement(db,saleId,{id:apiId(),variantId:l.variantId,nameSnapshot:l.name,skuSnapshot:l.sku,quantity:l.quantity,unitPriceMinor:l.unitPriceMinor,
   discountMinor:0,taxMinor:l.taxMinor,totalMinor:l.totalMinor,taxMode:l.taxMode,taxableMinor:l.taxableMinor,unitCostMinor:l.unitCostMinor,cogsTotalMinor:l.cogsTotalMinor,
   quantityScale:1,priceBasisQuantity:l.priceBasisQuantity,unitSnapshot:l.unit},linked)),
  // The fee is a line without a product, so lines add up to the total and the fee is refunded only when chosen.
  ...(order.deliveryFeeMinor>0?[orderItemStatement(db,saleId,{id:apiId(),variantId:null,nameSnapshot:'Delivery',skuSnapshot:null,quantity:1,unitPriceMinor:order.deliveryFeeMinor,
   discountMinor:0,taxMinor:0,totalMinor:order.deliveryFeeMinor,taxMode:'exclusive',taxableMinor:order.deliveryFeeMinor,unitCostMinor:0,cogsTotalMinor:0,
   quantityScale:1,priceBasisQuantity:1,unitSnapshot:'pcs'},linked)]:[]),
  orderPaymentStatement(db,saleId,p.userId,{method:body.method,amountMinor:order.totalMinor,changeMinor:0,reference},linked),
  // No stock movement: the units left stock when the order was placed.
  db.prepare(`INSERT INTO idempotency_keys(organization_id,key,request_hash,response,created_at) SELECT ?,?,?,?,? WHERE ${linked.sql}`)
   .bind(p.organizationId,key,hash,JSON.stringify({shopOrderId:id,orderId:saleId}),ts,...linked.args),
  saleCompletedStatement(db,sale,linked),
  db.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) SELECT ?,?,?,?,?,?,? WHERE ${linked.sql}`)
   .bind(apiId(),p.organizationId,p.userId,'shop.payment_confirmed',id,
    JSON.stringify({code:order.code,orderId:saleId,method:body.method,amountMinor:order.totalMinor}),ts,...linked.args)];
 let claimed=false;
 try{claimed=((await db.batch(statements))[0]?.meta.changes??0)>0;}
 catch(error){
  if(await accepted())return done(200);
  sqlError(error);
 }
 if(claimed){await noticeOrderUpdate(c,{orderId:id,code:order.code,email:order.customerEmail},'payment');return done(201);}
 if(await accepted())return done(200);
 await payable();
 return fail('CONFLICT','The order changed while payment was being confirmed. Nothing was recorded; try again.',409);
});

import {Hono} from 'hono';
import {shopOrderRequestSchema,type ShopFulfilment,type ShopOrderPlaced,type ShopOrderRequest,type ShopOrderStatus} from '@storefront/contracts';
import {allocateCogsOutflow,quoteSale,untrackedCogs,type SaleVariant} from '@storefront/domain';
import type {ApiContext,AppEnv} from './types';
import {apiId,asData,fail,jsonBody,now,parseBody,sqlError} from './types';
import {throttleAddress} from './client-key';
import {randomToken,requireOrigin,sha256,shopOrderToken,throttle} from './security';
import {noticeOrderPlaced} from './shop-notify';
import {resolveShop,sellableVariant,type SellableRow,type ShopSettingsRow} from './shop-public';
export const shopOrders=new Hono<AppEnv>();
type Shop=Awaited<ReturnType<typeof resolveShop>>;
type Item=ShopOrderRequest['items'][number];
type ShopLineRow=SellableRow&{id:string;name:string;sku:string|null;priceMinor:number;costMinor:number;taxRateBps:number;taxMode:'exclusive'|'inclusive';
 currency:string;trackStock:number;priceBasisQuantity:number;quantityStep:number;unit:string;onHand:number;totalCostMinor:number;avgCostMinor:number};
export type PricedLine={variantId:string;name:string;sku:string|null;quantity:number;unitPriceMinor:number;lineTotalMinor:number;
 taxMode:'exclusive'|'inclusive';taxableMinor:number;taxMinor:number};
/** Same tax and rounding rules as the register. Line totals, and so the subtotal, are what the shopper pays: tax included. */
export function priceShopLines(rows:readonly ShopLineRow[],items:readonly Item[],
 settings:Pick<ShopSettingsRow,'deliveryFeeMinor'|'freeDeliveryOverMinor'>,fulfilment:ShopFulfilment):
 {lines:PricedLine[];currency:string;subtotalMinor:number;deliveryFeeMinor:number;totalMinor:number}{
 const catalog=new Map<string,SaleVariant>(rows.map(r=>[r.id,{id:r.id,name:r.name,sku:r.sku,priceMinor:r.priceMinor,costMinor:r.costMinor,
  taxRateBps:r.taxRateBps,taxMode:r.taxMode,currency:r.currency,trackStock:r.trackStock===1,available:r.onHand,
  priceBasisQuantity:r.priceBasisQuantity,quantityScale:r.quantityScale,quantityStep:r.quantityStep,unit:r.unit}]));
 // quoteSale needs a tender; an open-ended cash one without rounding leaves the totals untouched.
 const quote=quoteSale(items.map(i=>({variantId:i.variantId,quantity:i.quantity})),catalog,{method:'cash',amountMinor:Number.MAX_SAFE_INTEGER});
 const subtotalMinor=quote.totals.totalMinor,free=settings.freeDeliveryOverMinor;
 const deliveryFeeMinor=fulfilment==='pickup'||(free!==null&&subtotalMinor>=free)?0:settings.deliveryFeeMinor;
 const totalMinor=subtotalMinor+deliveryFeeMinor;
 if(!Number.isSafeInteger(totalMinor))throw new RangeError('money overflow');
 return {currency:quote.currency,subtotalMinor,deliveryFeeMinor,totalMinor,lines:quote.lines.map(l=>({variantId:l.variantId,name:l.nameSnapshot,
  sku:l.skuSnapshot,quantity:l.quantity,unitPriceMinor:l.unitPriceMinor,lineTotalMinor:l.totalMinor,
  taxMode:l.taxMode,taxableMinor:l.taxableMinor,taxMinor:l.taxMinor}))};
}
const VISIBLE=`p.status='active' AND p.shop_visible=1`;
async function loadLines(c:ApiContext,shop:Shop,items:readonly Item[]):Promise<ShopLineRow[]>{
 const {results}=await c.env.DB.prepare(`SELECT v.id,v.name AS variantName,p.name AS productName,
  (SELECT COUNT(*) FROM variants o WHERE o.product_id=p.id) AS variantCount,v.sku,v.price_minor AS priceMinor,v.cost_minor AS costMinor,
  v.tax_rate_bps AS taxRateBps,v.tax_mode AS taxMode,v.currency,v.track_stock AS trackStock,v.tracking_mode AS trackingMode,v.batch_tracking AS batchTracking,
  v.is_bundle AS isBundle,v.measurement_mode AS measurementMode,v.quantity_scale AS quantityScale,v.price_basis_quantity AS priceBasisQuantity,
  v.quantity_step AS quantityStep,v.unit,COALESCE(sb.quantity,0) AS onHand,COALESCE(sb.total_cost_minor,0) AS totalCostMinor,COALESCE(sb.avg_cost_minor,0) AS avgCostMinor
  FROM variants v JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id AND ${VISIBLE}
  LEFT JOIN stock_balances sb ON sb.organization_id=v.organization_id AND sb.variant_id=v.id AND sb.store_id=?
  WHERE v.organization_id=? AND v.id IN (SELECT value FROM json_each(?))`)
  .bind(shop.storeId,shop.organizationId,JSON.stringify(items.map(i=>i.variantId))).all<Omit<ShopLineRow,'name'>&{variantName:string;productName:string;variantCount:number}>();
 const rows=results.map(({variantName,productName,variantCount,...r})=>({...r,
  name:variantCount===1||variantName===productName?productName:productName+' - '+variantName})).filter(sellableVariant);
 const found=new Map(rows.map(r=>[r.id,r]));
 const gone=items.filter(i=>!found.has(i.variantId)).map(i=>i.variantId);
 if(gone.length)fail('ITEM_UNAVAILABLE','Some items are no longer available in the shop. Remove them and try again.',422,gone);
 const short=items.filter(i=>{const r=found.get(i.variantId)!;return r.trackStock===1&&r.onHand<i.quantity;}).map(i=>i.variantId);
 if(short.length)fail('STOCK_CONFLICT','Some items do not have enough stock left.',409,short);
 return rows;
}
function requireOffered(shop:Shop,body:ShopOrderRequest):void{
 const s=shop.settings;
 if(body.fulfilment==='pickup'&&s.pickupEnabled!==1)fail('FULFILMENT_UNAVAILABLE','Store pickup is not available.',422);
 if((body.paymentPreference==='cod'&&s.codEnabled!==1)||(body.paymentPreference==='upi'&&!s.upiId))
  fail('PAYMENT_UNAVAILABLE','This payment option is not available.',422);
}
// 32 unambiguous characters, so a random byte maps to one without bias.
const CODE_ALPHABET='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const orderCode=()=>'SO-'+Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>CODE_ALPHABET[b%32]).join('');
function upiUri(shop:Shop,shopName:string,code:string,currency:string,totalMinor:number):string|null{
 const {upiId,upiPayee}=shop.settings;
 if(!upiId||currency!=='INR')return null;
 const amount=Math.floor(totalMinor/100)+'.'+String(totalMinor%100).padStart(2,'0');
 return `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiPayee||shopName)}&am=${amount}&cu=INR&tn=${code}`;
}
async function verifyTurnstile(c:ApiContext,token:string|undefined,ip:string):Promise<void>{
 const secret=c.env.TURNSTILE_SECRET;
 if(!secret)return;
 let passed=false;
 if(token){
  try{
   const reply=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({secret,response:token,...(ip==='unknown'?{}:{remoteip:ip})}),signal:AbortSignal.timeout(5000)});
   passed=(await reply.json<{success?:boolean}>()).success===true;
  }catch{fail('BOT_CHECK_UNAVAILABLE','The security check could not be completed. Try again.',503);}
 }
 if(!passed)fail('BOT_CHECK_FAILED','The security check failed. Reload the page and try again.',403);
}
// Shares idempotency_keys with the register under its own prefix, so a shopper-chosen key can never meet a register key.
const requestKey=(key:string)=>'shop:'+key;
type StoredReply={shopOrderId:string;placed:Omit<ShopOrderPlaced,'statusToken'>};
/** The original answer for this key, or null when the key is new. The token is never stored, only derived again. */
async function acceptedOrder(c:ApiContext,organizationId:string,key:string,hash:string):Promise<ShopOrderPlaced|null>{
 const prior=await c.env.DB.prepare('SELECT request_hash AS hash,response FROM idempotency_keys WHERE organization_id=? AND key=?')
  .bind(organizationId,requestKey(key)).first<{hash:string;response:string}>();
 if(!prior)return null;
 if(prior.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','The idempotency key was used for another request.',409);
 const {shopOrderId,placed}=JSON.parse(prior.response) as StoredReply;
 return {...placed,statusToken:await shopOrderToken(c,shopOrderId)};
}
// Failures caused by another writer between our read and our batch. Nothing was written: read again and re-decide.
const LOST_RACE=/WAC_COST_STALE|INSUFFICIENT_STOCK|UNTRACKED_STOCK_MOVEMENT|SERIAL_STOCK_MISMATCH|BATCH_STOCK_MISMATCH|FOREIGN KEY constraint failed|UNIQUE constraint failed: shop_orders\.code/;
const MAX_ATTEMPTS=6;
shopOrders.post('/shop/orders',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),shopOrderRequestSchema);
 if(body.paymentPreference==='pickup'&&body.fulfilment!=='pickup')fail('VALIDATION_ERROR','Pay at pickup needs store pickup.',422);
 if(new Set(body.items.map(i=>i.variantId)).size!==body.items.length)fail('VALIDATION_ERROR','Each item may appear only once.',422);
 const shop=await resolveShop(c),{website:_w,turnstileToken:_t,...request}=body;
 const hash=await sha256(JSON.stringify(request)),accepted=()=>acceptedOrder(c,shop.organizationId,body.idempotencyKey,hash);
 // Replays come first: a shopper whose connection dropped must get their order back, not a limit or a used bot check.
 const replay=await accepted();
 if(replay)return c.json(asData(replay));
 try{return c.json(asData(await placeOrder(c,shop,body,hash)),201);}
 catch(error){
  // The same request sent twice can commit at any point after the check above, and is then itself the reason for this
  // failure (it took the last stock, or the key). No rejection may be reported before looking for that order again.
  const won=await accepted();
  if(won)return c.json(asData(won));
  throw error;
 }
});
/** Places a new order or throws. The caller must look for an accepted order under the same key before reporting a throw. */
async function placeOrder(c:ApiContext,firstShop:Shop,body:ShopOrderRequest,hash:string):Promise<ShopOrderPlaced>{
 let shop=firstShop;
 const {organizationId}=shop,ip=c.req.header('cf-connecting-ip')??'unknown';
 await throttle(c,'shop-order',throttleAddress(ip),5);
 await verifyTurnstile(c,body.turnstileToken,ip);
 const org=await c.env.DB.prepare('SELECT name FROM organizations WHERE id=?').bind(organizationId).first<{name:string}>();
 for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
  if(attempt>1){
   await new Promise(resolve=>setTimeout(resolve,Math.random()*25*attempt));
   shop=await resolveShop(c);
   if(shop.organizationId!==organizationId)fail('SHOP_DISABLED','The online shop is not open.',404);
  }
  requireOffered(shop,body);
  const rows=await loadLines(c,shop,body.items);
  let priced:ReturnType<typeof priceShopLines>;
  try{priced=priceShopLines(rows,body.items,shop.settings,body.fulfilment);}
  catch(e){return fail('INVALID_CHECKOUT',e instanceof Error?e.message:'Invalid order.',422);}
  // A UPI link can only carry rupees; a shop in another currency has no way to be paid this way, so say so now.
  if(body.paymentPreference==='upi'&&priced.currency!=='INR')fail('PAYMENT_UNAVAILABLE','This payment option is not available.',422);
  const code=orderCode();
  const placed={code,totalMinor:priced.totalMinor,deliveryFeeMinor:priced.deliveryFeeMinor,paymentPreference:body.paymentPreference};
  // A filled honeypot gets an ordinary-looking answer and no order. It never carries a payment link: nobody may pay for nothing.
  if(body.website)return {...placed,statusToken:randomToken(),upiUri:null};
  const shopOrderId=apiId(),token=await shopOrderToken(c,shopOrderId);
  const stored:StoredReply={shopOrderId,placed:{...placed,
   upiUri:body.paymentPreference==='upi'?upiUri(shop,org?.name??'',code,priced.currency,priced.totalMinor):null}};
  try{await c.env.DB.batch(placementStatements(c,shop,body,rows,priced,{shopOrderId,code,tokenHash:await sha256(token),hash,stored}));}
  catch(error){
   if(LOST_RACE.test(String(error instanceof Error?error.message:error)))continue;
   sqlError(error);
  }
  if(body.customer.email)await noticeOrderPlaced(c,{orderId:shopOrderId,code,email:body.customer.email,currency:priced.currency,fulfilment:body.fulfilment,
   paymentPreference:body.paymentPreference,items:priced.lines,deliveryFeeMinor:priced.deliveryFeeMinor,totalMinor:priced.totalMinor,
   upiUri:stored.placed.upiUri,upiId:shop.settings.upiId});
  return {...stored.placed,statusToken:token};
 }
 return fail('SHOP_BUSY','The shop is very busy. No order was placed; try again.',503);
}
function placementStatements(c:ApiContext,shop:Shop,body:ShopOrderRequest,rows:readonly ShopLineRow[],priced:ReturnType<typeof priceShopLines>,
 order:{shopOrderId:string;code:string;tokenHash:string;hash:string;stored:StoredReply}):D1PreparedStatement[]{
 const db=c.env.DB,ts=now(),byId=new Map(rows.map(r=>[r.id,r])),s=shop.settings;
 const snapshot=JSON.stringify(rows.map(r=>({id:r.id,price:r.priceMinor,tax:r.taxRateBps,mode:r.taxMode,currency:r.currency,tracked:r.trackStock})));
 // Inserts no row when the shop, a price or a product's availability changed since it was read; the item insert below
 // then breaks its foreign key and the whole batch rolls back.
 const statements=[db.prepare(`INSERT INTO shop_orders(id,organization_id,store_id,code,fulfilment,payment_preference,customer_name,customer_phone,customer_email,
   address_json,currency,subtotal_minor,delivery_fee_minor,total_minor,token_hash,idempotency_key,request_hash,created_at,updated_at)
  SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
  WHERE EXISTS(SELECT 1 FROM shop_settings WHERE organization_id=? AND enabled=1 AND store_id=? AND delivery_fee_minor=? AND free_delivery_over_minor IS ?
    AND pickup_enabled=? AND cod_enabled=? AND upi_id IS ?)
   AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM variants v
    JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id AND ${VISIBLE}
    WHERE v.organization_id=? AND v.id=json_extract(j.value,'$.id') AND v.price_minor=json_extract(j.value,'$.price')
     AND v.tax_rate_bps=json_extract(j.value,'$.tax') AND v.tax_mode=json_extract(j.value,'$.mode') AND v.currency=json_extract(j.value,'$.currency')
     AND v.track_stock=json_extract(j.value,'$.tracked') AND v.tracking_mode='none' AND v.batch_tracking=0 AND v.is_bundle=0
     AND v.measurement_mode='unit' AND v.quantity_scale=1))`)
  .bind(order.shopOrderId,shop.organizationId,shop.storeId,order.code,body.fulfilment,body.paymentPreference,body.customer.name,body.customer.phone,
   body.customer.email??null,body.fulfilment==='delivery'?JSON.stringify(body.address):null,priced.currency,priced.subtotalMinor,priced.deliveryFeeMinor,
   priced.totalMinor,order.tokenHash,body.idempotencyKey,order.hash,ts,ts,
   shop.organizationId,shop.storeId,s.deliveryFeeMinor,s.freeDeliveryOverMinor,s.pickupEnabled,s.codEnabled,s.upiId,snapshot,shop.organizationId)];
 for(const line of priced.lines){
  const row=byId.get(line.variantId)!,untracked=row.trackStock===1?null:untrackedCogs(row.costMinor,line.quantity,row.priceBasisQuantity);
  statements.push(db.prepare(`INSERT INTO shop_order_items(id,shop_order_id,variant_id,name_snapshot,sku_snapshot,quantity,unit_price_minor,line_total_minor,
    tax_mode,tax_rate_bps,taxable_minor,tax_minor,price_basis_quantity,unit,untracked_unit_cost_minor,untracked_cogs_minor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
   .bind(apiId(),order.shopOrderId,line.variantId,line.name,line.sku,line.quantity,line.unitPriceMinor,line.lineTotalMinor,
    line.taxMode,row.taxRateBps,line.taxableMinor,line.taxMinor,row.priceBasisQuantity,row.unit,untracked===null?null:row.costMinor,untracked));
  if(row.trackStock!==1)continue;
  const fallback=row.avgCostMinor>0?row.avgCostMinor:Math.round(row.costMinor/row.priceBasisQuantity);
  const cogs=allocateCogsOutflow(row.onHand,row.totalCostMinor,line.quantity,fallback);
  statements.push(db.prepare('INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,unit_cost_minor,cost_delta_minor,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
   .bind(apiId(),shop.organizationId,shop.storeId,line.variantId,-line.quantity,'shop_reserve',order.shopOrderId,cogs.unitCostMinor,-cogs.totalCostMinor,ts));
 }
 statements.push(db.prepare('INSERT INTO idempotency_keys(organization_id,key,request_hash,response,created_at) VALUES(?,?,?,?,?)')
  .bind(shop.organizationId,requestKey(body.idempotencyKey),order.hash,JSON.stringify(order.stored),ts));
 return statements;
}
shopOrders.get('/shop/orders/:code',async c=>{
 const shop=await resolveShop(c),token=c.req.header('X-Order-Token')??'';
 // One lookup by code and token hash: a wrong token and an unknown code give the same answer.
 const row=await c.env.DB.prepare(`SELECT id,code,status,payment_state AS paymentState,fulfilment,total_minor AS totalMinor,delivery_fee_minor AS deliveryFeeMinor
  FROM shop_orders WHERE organization_id=? AND code=? AND token_hash=?`)
  .bind(shop.organizationId,c.req.param('code'),await sha256(token)).first<Omit<ShopOrderStatus,'items'>&{id:string}>();
 if(!row)return fail('NOT_FOUND','Order not found.',404);
 const items=await c.env.DB.prepare(`SELECT name_snapshot AS name,quantity,line_total_minor AS lineTotalMinor FROM shop_order_items
  WHERE shop_order_id=? ORDER BY rowid`).bind(row.id).all<ShopOrderStatus['items'][number]>();
 const {id:_,...order}=row;
 return c.json(asData({...order,items:items.results} satisfies ShopOrderStatus));
});

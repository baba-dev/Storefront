import {receiptSettings,receiptProducts,shareImages} from './receipt-presentation';
import {Hono} from 'hono';
import * as z from 'zod';
import type {AppEnv,ApiContext} from './types';
import {asData,fail,jsonBody,now,parseBody,requirePermission} from './types';
import {pepper,sha256,throttle} from './security';
import {requireVerifiedEmail} from './email';
export const receiptShares=new Hono<AppEnv>();
export const publicReceipts=new Hono<AppEnv>();
const uuid=z.string().uuid();
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
async function tokenFor(c:ApiContext,id:string,organizationId:string){
 const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(pepper(c)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',key,enc.encode('storefront-receipt-share-v1:'+organizationId+':'+id)));
}
type Share={id:string;organizationId:string;orderId:string;actorId:string;kind:string;expiresAt:number;revokedAt:number|null};
const shareColumns='id,organization_id AS organizationId,order_id AS orderId,actor_id AS actorId,kind,expires_at AS expiresAt,revoked_at AS revokedAt';
async function authorizedOrder(c:ApiContext,p:ReturnType<typeof requirePermission>,orderId:string){
 const order=await c.env.DB.prepare(`SELECT o.id,o.cashier_id AS cashierId,o.order_number AS number,o.status,o.currency,o.created_at AS createdAt,
 o.subtotal_minor AS subtotalMinor,o.discount_minor AS discountMinor,o.tax_minor AS taxMinor,o.rounding_minor AS roundingMinor,o.total_minor AS totalMinor,
 st.name AS storeName,st.phone,st.email,st.website,org.receipt_template AS raw,org.receipt_header AS header,org.receipt_footer AS footer,org.name AS organizationName
 FROM orders o JOIN stores st ON st.id=o.store_id AND st.organization_id=o.organization_id JOIN organizations org ON org.id=o.organization_id
 WHERE o.id=? AND o.organization_id=?`).bind(orderId,p.organizationId).first<{id:string;cashierId:string;number:string|null;status:string;currency:string;createdAt:number;subtotalMinor:number;discountMinor:number;taxMinor:number;roundingMinor:number;totalMinor:number;storeName:string;organizationName:string;phone:string|null;email:string|null;website:string|null;raw:string|null;header:string|null;footer:string|null}>();
 if(!order||p.role==='cashier'&&order.cashierId!==p.userId)fail('NOT_FOUND','Receipt not found.',404);
 if(!['completed','partially_returned','returned'].includes(order!.status))fail('RECEIPT_NOT_FINAL','Only recorded sales can be shared.',409);
 return order!;
}
async function findShare(c:ApiContext,organizationId:string,orderId:string,id:string){
 return c.env.DB.prepare('SELECT '+shareColumns+' FROM receipt_shares WHERE id=? AND organization_id=? AND order_id=?').bind(id,organizationId,orderId).first<Share>();
}
const active=(s:Share|null):s is Share=>!!s&&!s.revokedAt&&s.expiresAt>now();
receiptShares.post('/orders/:id/receipt-shares',async c=>{
 const p=requirePermission(c,'sales:create'),orderId=c.req.param('id'),body=parseBody(await jsonBody(c),z.object({id:uuid,kind:z.enum(['standard','gift'])}));
 const order=await authorizedOrder(c,p,orderId);
 let row=await findShare(c,p.organizationId,orderId,body.id);
 const findActive=()=>c.env.DB.prepare('SELECT '+shareColumns+' FROM receipt_shares WHERE organization_id=? AND order_id=? AND actor_id=? AND kind=? AND revoked_at IS NULL AND expires_at>?').bind(p.organizationId,orderId,p.userId,body.kind,now()).first<Share>();
 if(!row)row=await findActive();
 if(!row){
  await throttle(c,'receipt-share-create',p.organizationId,100);
  const items=await c.env.DB.prepare(`SELECT oi.id,name_snapshot AS name,oi.quantity,oi.unit_price_minor AS unitPriceMinor,oi.discount_minor AS discountMinor,oi.tax_minor AS taxMinor,
   oi.total_minor AS totalMinor,COALESCE(rq.quantity,0) AS returnedQuantity FROM order_items oi
   LEFT JOIN returned_quantities rq ON rq.order_item_id=oi.id WHERE oi.order_id=? ORDER BY oi.id`).bind(order.id).all<Record<string,unknown>>();
  const template=body.kind==='standard'?receiptSettings(order.raw).receiptTemplate:null;
  const extras=new Map<string,{imageUrl?:string|null;shortDescription?:string|null}>();
  let presentation={};
  if(template){
   const {show,texts}=template;
   const products:Awaited<ReturnType<typeof receiptProducts>>=show.productImage||show.productDescription?await receiptProducts(c,p.organizationId,order.id):new Map();
   const image=await shareImages(c,p.organizationId,template,products);
   presentation={
    receiptTemplate:{...template,logoAssetId:null,texts:{...texts,header:texts.header||order.header||'',footer:texts.footer||order.footer||''}},
    ...(show.logo?{logoUrl:image(template.logoAssetId)}:{}),
    ...(show.storeContact?{storeContact:{phone:order.phone,email:order.email,website:order.website}}:{})
   };
   for(const item of items.results){
    const product=products.get(String(item.id));
    if(product)extras.set(String(item.id),{
     ...(show.productImage?{imageUrl:image(product.assetId)}:{}),
     ...(show.productDescription?{shortDescription:product.shortDescription}:{})
    });
   }
  }
  const snapshot={kind:body.kind,number:order.number??'Receipt',store:order.storeName,merchant:order.organizationName,createdAt:order.createdAt,issuedAt:now(),
   status:order.status,...presentation,lines:items.results.map(x=>({name:x.name,quantity:x.quantity,returnedQuantity:x.returnedQuantity,...(body.kind==='standard'?{...extras.get(String(x.id)),unitPriceMinor:x.unitPriceMinor,discountMinor:x.discountMinor,taxMinor:x.taxMinor,totalMinor:x.totalMinor}:{})})),
   ...(body.kind==='standard'?{currency:order.currency,subtotalMinor:order.subtotalMinor,discountMinor:order.discountMinor,taxMinor:order.taxMinor,roundingMinor:order.roundingMinor,totalMinor:order.totalMinor}:{})};
  const token=await tokenFor(c,body.id,p.organizationId),hash=await sha256(token),created=now();
  await c.env.DB.batch([
   c.env.DB.prepare('UPDATE receipt_shares SET revoked_at=? WHERE organization_id=? AND order_id=? AND actor_id=? AND kind=? AND revoked_at IS NULL AND expires_at<=?').bind(created,p.organizationId,orderId,p.userId,body.kind,created),
   c.env.DB.prepare('INSERT OR IGNORE INTO receipt_shares(id,organization_id,order_id,actor_id,token_hash,kind,snapshot_json,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(body.id,p.organizationId,orderId,p.userId,hash,body.kind,JSON.stringify(snapshot),created,created+7*86400)
  ]);
  row=await findShare(c,p.organizationId,orderId,body.id)??await findActive();
 }
 if(!row||row.kind!==body.kind||row.actorId!==p.userId)fail('RECEIPT_SHARE_CONFLICT','Link reference is already in use.',409);
 if(!active(row))fail('RECEIPT_SHARE_EXPIRED','This link is expired or revoked. Create a new link.',409);
 return c.json(asData({id:row.id,token:await tokenFor(c,row.id,p.organizationId),expiresAt:row.expiresAt}));
});
receiptShares.post('/orders/:id/receipt-shares/revoke',async c=>{
 const p=requirePermission(c,'sales:create'),orderId=c.req.param('id');await authorizedOrder(c,p,orderId);
 const result=await c.env.DB.prepare('UPDATE receipt_shares SET revoked_at=? WHERE organization_id=? AND order_id=? AND revoked_at IS NULL').bind(now(),p.organizationId,orderId).run();
 return c.json(asData({revoked:result.meta.changes??0}));
});
publicReceipts.post('/receipt-shares/redeem',async c=>{
 const body=parseBody(await jsonBody(c),z.object({token:z.string().regex(/^[a-f0-9]{64}$/)}));
 const row=await c.env.DB.prepare('SELECT snapshot_json AS snapshotJson FROM receipt_shares WHERE token_hash=? AND revoked_at IS NULL AND expires_at>?').bind(await sha256(body.token),now()).first<{snapshotJson:string}>();
 if(!row)fail('NOT_FOUND','Receipt link is invalid, expired or revoked.',404);
 c.header('Referrer-Policy','no-referrer');c.header('X-Robots-Tag','noindex, nofollow, noarchive');
 return c.json(asData(JSON.parse(row!.snapshotJson)));
});
receiptShares.post('/orders/:id/receipt-shares/email',async c=>{
 const p=requirePermission(c,'sales:create'),orderId=c.req.param('id'),body=parseBody(await jsonBody(c),z.object({shareId:uuid,email:z.string().trim().email().max(254)}));
 await authorizedOrder(c,p,orderId);
 const row=await findShare(c,p.organizationId,orderId,body.shareId);
 if(!active(row))fail('NOT_FOUND','Receipt link is invalid, expired or revoked.',404);
 await requireVerifiedEmail(c,p.userId);
 if(!c.env.RESEND_API_KEY||!c.env.EMAIL_FROM||!c.env.APP_BASE_URL?.startsWith('https://'))fail('MAIL_NOT_CONFIGURED','Receipt email is not configured.',503);
 const recipient=body.email,recipientHash=await sha256(pepper(c)+':receipt-email:'+recipient.toLowerCase());
 const url=new URL('/shared-receipt',c.env.APP_BASE_URL);url.hash=await tokenFor(c,row!.id,p.organizationId);
 const payload={from:c.env.EMAIL_FROM,to:[recipient],subject:'Your Storefront receipt',text:'Your requested receipt is available for seven days from creation.\n\n'+url.href+'\n\nIf you did not request this receipt, ignore this email.'};
 const payloadHash=await sha256(JSON.stringify(payload)),deliveryKey=await sha256('receipt-delivery:'+p.organizationId+':'+row!.id+':'+recipientHash);
 const find=()=>c.env.DB.prepare('SELECT payload_hash AS payloadHash,created_at AS createdAt,accepted_at AS acceptedAt FROM receipt_share_deliveries WHERE id=?').bind(deliveryKey).first<{payloadHash:string;createdAt:number;acceptedAt:number|null}>();
 let prior=await find();
 if(!prior){await throttle(c,'receipt-email',p.organizationId,30);await c.env.DB.prepare('INSERT OR IGNORE INTO receipt_share_deliveries(id,share_id,recipient_hash,payload_hash,created_at) VALUES(?,?,?,?,?)').bind(deliveryKey,row!.id,recipientHash,payloadHash,now()).run();prior=await find();}
 if(!prior||prior.payloadHash!==payloadHash)fail('MAIL_REFERENCE_CONFLICT','Delivery details changed. Review the original delivery.',409);
 if(prior.acceptedAt)return c.json(asData({status:'accepted',alreadyAccepted:true}));
 // Provider deduplication is only guaranteed for 24h. Do not blindly resend an ambiguous attempt after 23h.
 if(now()-prior.createdAt>=23*3600)fail('MAIL_REVIEW_REQUIRED','Original email acceptance is unknown. Check provider logs before creating another link.',409);
 let response:Response;
 try{response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+c.env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'storefront-receipt/'+deliveryKey},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});}catch{return fail('MAIL_UNCONFIRMED','Email acceptance is unknown. Retry the same link and recipient.',503);}
 if(!response.ok)fail('MAIL_UNCONFIRMED','Email acceptance is not confirmed. Retry the same link and recipient or review provider logs.',503);
 const accepted=await response.json().catch(()=>null) as {id?:string}|null;
 if(!accepted?.id)fail('MAIL_UNCONFIRMED','Email acceptance is not confirmed. Retry the same link and recipient.',503);
 await c.env.DB.prepare('UPDATE receipt_share_deliveries SET accepted_at=?,provider_id=? WHERE id=? AND accepted_at IS NULL').bind(now(),accepted!.id,deliveryKey).run();
 return c.json(asData({status:'accepted',alreadyAccepted:false}));
});

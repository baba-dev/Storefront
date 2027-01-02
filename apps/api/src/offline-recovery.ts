import {Hono} from 'hono';
import * as z from 'zod';
import type {AppEnv} from './types';
import {asData,apiId,fail,jsonBody,now,parseBody,requirePermission,sqlError} from './types';

const recovery=new Hono<AppEnv>();
const uuid=z.string().uuid();
/** Manager-authenticated review of a rejected offline payment.
 * No money, payment, or inventory changes are made by this endpoint.
 */
recovery.post('/offline-recovery/reviews',async c=>{
 const p=requirePermission(c,'sales:refund');
 const body=parseBody(await jsonBody(c),z.object({
  idempotencyKey:uuid,storeId:uuid,registerSessionId:uuid,
  resolution:z.enum(['cash_refunded','cash_not_taken','handled_in_another_order']),
  note:z.string().trim().min(12).max(600),
  orderId:uuid.optional()
 }));
 if(body.resolution==='handled_in_another_order'&&!body.orderId)
  fail('ORDER_REQUIRED','Select the verified order used to settle this sale.',422);
 if(body.resolution!=='handled_in_another_order'&&body.orderId)
  fail('ORDER_NOT_APPLICABLE','An order reference only applies to a recorded replacement order.',422);
 const valid=await c.env.DB.prepare(`SELECT 1 FROM register_sessions s
  JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
  JOIN stores st ON st.id=r.store_id AND st.organization_id=s.organization_id
  WHERE s.id=? AND s.organization_id=? AND st.id=?`)
  .bind(body.registerSessionId,p.organizationId,body.storeId).first();
 if(!valid)fail('NOT_FOUND','Register shift and store do not belong to this business.',404);
 if(body.orderId){
  const order=await c.env.DB.prepare('SELECT 1 FROM orders WHERE id=? AND organization_id=? AND store_id=?')
   .bind(body.orderId,p.organizationId,body.storeId).first();
  if(!order)fail('NOT_FOUND','The replacement order was not found in this store.',404);
 }
 // Refuse a cash-decision audit that contradicts an already committed sale.
 const sale=await c.env.DB.prepare('SELECT response FROM idempotency_keys WHERE organization_id=? AND key=?')
 .bind(p.organizationId,body.idempotencyKey).first<{response:string}>();
 if(sale)fail('ORDER_ALREADY_RECORDED',
  'This checkout was already committed. Open its real order receipt instead of recording a local cash adjustment.',409);
 const prior=await c.env.DB.prepare(`SELECT id,store_id AS storeId,register_session_id AS shiftId,
  resolution,related_order_id AS orderId,review_note AS note
  FROM offline_recovery_reviews WHERE organization_id=? AND request_key=?`)
  .bind(p.organizationId,body.idempotencyKey).first<{
   id:string;storeId:string;shiftId:string;resolution:string;orderId:string|null;note:string
  }>();
 if(prior){
  if(prior.storeId!==body.storeId||prior.shiftId!==body.registerSessionId||
   prior.resolution!==body.resolution||(prior.orderId??undefined)!==body.orderId||
   prior.note!==body.note)
    fail('RECOVERY_REVIEW_CONFLICT','This local sale has already been reviewed differently.',409);
  return c.json(asData({id:prior.id,resolution:prior.resolution,alreadyReviewed:true}));
 }
 const reviewId=apiId(),timestamp=now();
 try{await c.env.DB.batch([
  // Exactly one of checkout or manager review can win this key atomically.
  c.env.DB.prepare('INSERT INTO checkout_key_fences(organization_id,request_key,kind,created_at) VALUES(?,?,?,?)')
   .bind(p.organizationId,body.idempotencyKey,'review',timestamp),
  c.env.DB.prepare(`INSERT INTO offline_recovery_reviews(id,organization_id,store_id,register_session_id,
   request_key,resolution,related_order_id,review_note,actor_id,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`)
   .bind(reviewId,p.organizationId,body.storeId,body.registerSessionId,body.idempotencyKey,
    body.resolution,body.orderId??null,body.note,p.userId,timestamp),
  c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
   VALUES(?,?,?,?,?,?,?)`)
   .bind(apiId(),p.organizationId,p.userId,'offline.recovery_reviewed',reviewId,
    JSON.stringify({idempotencyKey:body.idempotencyKey,storeId:body.storeId,
     shiftId:body.registerSessionId,resolution:body.resolution,relatedOrderId:body.orderId??null}),
    timestamp)
 ]);}catch(e){
  const committed=await c.env.DB.prepare('SELECT 1 FROM idempotency_keys WHERE organization_id=? AND key=?')
   .bind(p.organizationId,body.idempotencyKey).first();
  if(committed)fail('ORDER_ALREADY_RECORDED',
   'The server committed this payment while review was in progress. Open its real receipt instead.',409);
  sqlError(e);
 }
 return c.json(asData({id:reviewId,resolution:body.resolution,alreadyReviewed:false}),201);
});
export default recovery;

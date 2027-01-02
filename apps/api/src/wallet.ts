import { Hono } from 'hono';
import * as z from 'zod';
import { loyaltySchema, walletAdjustmentSchema, type WalletBalance, type WalletEntry } from '@storefront/contracts';
import { apiId, asData, fail, jsonBody, now, parseBody, principal, requirePermission, sqlError, type ApiContext, type AppEnv } from './types';
import { sha256, throttle, verifyPin } from './security';

const wallet=new Hono<AppEnv>();
export default wallet;
export const rulesFor=(raw:string|null)=>raw?loyaltySchema.parse(JSON.parse(raw)):
 {enabled:false,pointsPerMajorUnit:1,redeemValueMinorPerPoint:1,minRedeemPoints:1};

export async function readWallet(c:ApiContext,customerId:string){
 const org=principal(c).organizationId;
 const row=await c.env.DB.prepare(`SELECT o.currency,o.loyalty_json AS raw,coalesce(e.credit_after,0) AS creditMinor,
  coalesce(e.points_after,0) AS points,coalesce(e.revision,0) AS revision
  FROM customers cu JOIN organizations o ON o.id=cu.organization_id
  LEFT JOIN wallet_events e ON e.organization_id=cu.organization_id AND e.customer_id=cu.id
  WHERE cu.id=? AND cu.organization_id=? ORDER BY e.revision DESC LIMIT 1`)
  .bind(customerId,org).first<WalletBalance & {currency:string;raw:string|null}>();
 if(!row)fail('CUSTOMER_NOT_FOUND','Customer not found.',404);
 return {...row,customerId,rules:rulesFor(row.raw)};
}

type Movement={
 kind:'sale'|'return'|'adjust'; customerId:string;storeId:string;orderId?:string;refundId?:string;
 creditDelta:number;pointsDelta:number;key:string;hash:string;reason:string;detail:Record<string,unknown>;
};
export function postMovement(c:ApiContext,before:WalletBalance,m:Movement){
 const p=principal(c);
 const creditMinor=before.creditMinor+m.creditDelta,points=before.points+m.pointsDelta,revision=before.revision+1;
 if(creditMinor<0)fail('INSUFFICIENT_STORE_CREDIT','Not enough store credit.',409);
 if(points<0)fail('INSUFFICIENT_POINTS','Not enough loyalty points.',409);
 if(![creditMinor,points,revision].every(Number.isSafeInteger))fail('BALANCE_OVERFLOW','Balance exceeds supported precision.',422);
 const statement=c.env.DB.prepare(`INSERT INTO wallet_events(id,organization_id,customer_id,store_id,actor_id,revision,kind,
  order_id,refund_id,credit_delta,points_delta,credit_after,points_after,request_key,request_hash,reason,detail_json,created_at)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(apiId(),p.organizationId,m.customerId,m.storeId,p.userId,revision,m.kind,
  m.orderId??null,m.refundId??null,m.creditDelta,m.pointsDelta,creditMinor,points,m.key,m.hash,m.reason,JSON.stringify(m.detail),now());
 return {statement,after:{customerId:m.customerId,creditMinor,points,revision}};
}

wallet.get('/customers/:id/wallet',async c=>{
 const p=requirePermission(c,'credit:read'),customerId=c.req.param('id');
 const {raw,...balance}=await readWallet(c,customerId);
 const cursor=parseBody(c.req.query('before'),z.coerce.number().int().positive().safe().optional());
 const entries=p.role==='cashier'?[]:(await c.env.DB.prepare(`SELECT id,kind,revision,credit_delta AS creditDelta,
   points_delta AS pointsDelta,credit_after AS creditMinor,points_after AS points,reason,created_at AS createdAt,
   coalesce(json_extract(detail_json,'$.shortfallPoints'),0) AS shortfallPoints FROM wallet_events
   WHERE organization_id=? AND customer_id=? AND revision<=? ORDER BY revision DESC LIMIT 21`)
  .bind(p.organizationId,customerId,Math.min(balance.revision,(cursor??Number.MAX_SAFE_INTEGER)-1)).all<WalletEntry>()).results;
 return c.json(asData({...balance,entries:entries.slice(0,20),next:entries.length>20?entries[19]!.revision:null}));
});

wallet.post('/customers/:id/wallet/adjustments',async c=>{
 const p=requirePermission(c,'credit:adjust'),customerId=c.req.param('id');
 const {pin,...body}=parseBody(await jsonBody(c),walletAdjustmentSchema);
 if(c.req.header('Idempotency-Key')!==body.idempotencyKey)fail('IDEMPOTENCY_REQUIRED','Matching adjustment key required.',422);
 const hash=await sha256(JSON.stringify([customerId,p.userId,body]));
 const prior=async()=>{
  const row=await c.env.DB.prepare(`SELECT request_hash AS hash,credit_after AS creditMinor,points_after AS points,revision
   FROM wallet_events WHERE organization_id=? AND kind='adjust' AND request_key=?`)
   .bind(p.organizationId,body.idempotencyKey).first<WalletBalance & {hash:string}>();
  if(!row)return null;
  if(row.hash!==hash)fail('DUPLICATE_IDEMPOTENCY_CONFLICT','Adjustment details changed.',409);
  return {customerId,creditMinor:row.creditMinor,points:row.points,revision:row.revision};
 };
 const replay=await prior();
 if(replay)return c.json(asData(replay));
 await throttle(c,'wallet-pin',p.organizationId+':'+p.userId,8);
 const member=await c.env.DB.prepare("SELECT pin_hash AS pin FROM memberships WHERE organization_id=? AND user_id=? AND status='active'")
  .bind(p.organizationId,p.userId).first<{pin:string|null}>();
 if(!await verifyPin(c,p.userId,p.organizationId,pin,member?.pin))fail('INVALID_PIN','Check your manager PIN in Settings.',403);
 const balance=await readWallet(c,customerId);
 if(balance.revision!==body.revision){
  const accepted=await prior();
  if(accepted)return c.json(asData(accepted));
  fail('WALLET_CHANGED','Balance changed. Refresh this customer before adjusting.',409);
 }
 const movement=postMovement(c,balance,{kind:'adjust',customerId,storeId:body.storeId,key:body.idempotencyKey,hash,
  reason:body.reason,creditDelta:body.unit==='credit'?body.delta:0,pointsDelta:body.unit==='points'?body.delta:0,detail:{unit:body.unit}});
 try{await movement.statement.run();}catch(err){
  const accepted=await prior();
  if(accepted)return c.json(asData(accepted));
  sqlError(err);
 }
 return c.json(asData(movement.after),201);
});

wallet.get('/loyalty',async c=>{
 const p=requirePermission(c,'loyalty:manage');
 const row=await c.env.DB.prepare('SELECT loyalty_json AS raw FROM organizations WHERE id=?').bind(p.organizationId).first<{raw:string|null}>();
 return c.json(asData(rulesFor(row?.raw??null)));
});
wallet.put('/loyalty',async c=>{
 const p=requirePermission(c,'loyalty:manage'),rules=parseBody(await jsonBody(c),loyaltySchema);
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE organizations SET loyalty_json=? WHERE id=?').bind(JSON.stringify(rules),p.organizationId),
  c.env.DB.prepare("INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,'loyalty.updated',?,?,?)")
   .bind(apiId(),p.organizationId,p.userId,p.organizationId,JSON.stringify(rules),now())
 ]);
 return c.json(asData(rules));
});

wallet.get('/reports/credit-liability',async c=>{
 const p=requirePermission(c,'reports:read');
 const row=await c.env.DB.prepare(`SELECT
  (SELECT currency FROM organizations WHERE id=?1) AS currency,
  coalesce(sum(credit_after),0) AS outstandingMinor,count(CASE WHEN credit_after>0 THEN 1 END) AS customers,
  coalesce(sum(points_after),0) AS points,
  (SELECT count(*) FROM wallet_events WHERE organization_id=?1 AND json_extract(detail_json,'$.shortfallPoints')>0) AS shortfalls,
  (SELECT coalesce(sum(credit_delta),0) FROM wallet_events WHERE organization_id=?1 AND credit_delta>0) AS issuedMinor,
  (SELECT coalesce(sum(-credit_delta),0) FROM wallet_events WHERE organization_id=?1 AND kind='sale') AS spentMinor
  FROM wallet_current WHERE organization_id=?1`).bind(p.organizationId).first();
 const exceptions=await c.env.DB.prepare(`SELECT e.order_id AS orderId,e.refund_id AS refundId,o.order_number AS orderNumber,
   json_extract(e.detail_json,'$.shortfallPoints') AS points
   FROM wallet_events e JOIN orders o ON o.id=e.order_id AND o.organization_id=e.organization_id
   WHERE e.organization_id=? AND e.kind='return' AND json_extract(e.detail_json,'$.shortfallPoints')>0
   ORDER BY e.created_at DESC,e.id DESC LIMIT 10`).bind(p.organizationId).all();
 return c.json(asData({...row,exceptions:exceptions.results}));
});

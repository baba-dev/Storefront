import {Hono} from 'hono';
import * as z from 'zod';
import type {AppEnv} from './types';
import {apiId,asData,fail,jsonBody,now,parseBody,requirePermission} from './types';
import {sha256,throttle} from './security';
export const displayPairs=new Hono<AppEnv>();
export const publicDisplays=new Hono<AppEnv>();
const uuid=z.string().uuid();
const idle={v:1,kind:'snapshot',demo:false,active:false,items:[],total:''};
displayPairs.post('/display-pairs',async c=>{
 const p=requirePermission(c,'register:open'),body=parseBody(await jsonBody(c),z.object({shiftId:uuid}));
 const shift=await c.env.DB.prepare('SELECT id FROM register_sessions WHERE id=? AND organization_id=? AND closed_at IS NULL').bind(body.shiftId,p.organizationId).first();
 if(!shift)fail('NOT_FOUND','Open shift not found.',404);
 await throttle(c,'display-pair-create',p.organizationId+':'+p.userId,20);
 const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join(''),id=apiId(),created=now(),expiresAt=created+7200;
 await c.env.DB.batch([
  c.env.DB.prepare('DELETE FROM display_pairs WHERE organization_id=? AND expires_at<?').bind(p.organizationId,created-86400),
  c.env.DB.prepare('UPDATE display_pairs SET revoked_at=? WHERE organization_id=? AND shift_id=? AND actor_id=? AND revoked_at IS NULL').bind(created,p.organizationId,body.shiftId,p.userId),
  c.env.DB.prepare('INSERT INTO display_pairs(id,organization_id,shift_id,actor_id,auth_session_id,token_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,p.organizationId,body.shiftId,p.userId,p.sessionId,await sha256(token),created,expiresAt)
 ]);
 return c.json(asData({id,token,expiresAt}),201);
});
const publishSchema=z.discriminatedUnion('state',[
 z.object({state:z.literal('idle')}),
 z.object({state:z.literal('cart'),items:z.array(z.object({name:z.string().max(180),quantity:z.number().int().min(1).max(100000)})).max(50),total:z.string().max(80)}),
 z.object({state:z.literal('confirmed'),orderId:uuid})
]);
displayPairs.post('/display-pairs/:id/publish',async c=>{
 const p=requirePermission(c,'register:open'),id=c.req.param('id'),body=parseBody(await jsonBody(c),publishSchema);
 const row=await c.env.DB.prepare(`SELECT d.shift_id AS shiftId FROM display_pairs d JOIN register_sessions s ON s.id=d.shift_id AND s.organization_id=d.organization_id
  WHERE d.id=? AND d.organization_id=? AND d.actor_id=? AND d.auth_session_id=? AND d.revoked_at IS NULL AND d.expires_at>? AND s.closed_at IS NULL`).bind(id,p.organizationId,p.userId,p.sessionId,now()).first<{shiftId:string}>();
 if(!row)fail('NOT_FOUND','Pairing expired or revoked.',404);
 let snapshot:unknown=idle;
 if(body.state==='cart')snapshot={v:1,kind:'snapshot',demo:false,active:true,items:body.items,total:body.total};
 if(body.state==='confirmed'){
  const order=await c.env.DB.prepare("SELECT total_minor AS totalMinor,currency FROM orders WHERE id=? AND organization_id=? AND register_session_id=? AND cashier_id=? AND status='completed'").bind(body.orderId,p.organizationId,row!.shiftId,p.userId).first<{totalMinor:number;currency:string}>();
  if(!order)fail('NOT_FOUND','Confirmed sale not found for this register operator.',404);
  const fmt=new Intl.NumberFormat('en',{style:'currency',currency:order!.currency});
  snapshot={v:1,kind:'confirmed',demo:false,total:fmt.format(order!.totalMinor/10**(fmt.resolvedOptions().maximumFractionDigits??2))};
 }
 const result=await c.env.DB.prepare(`UPDATE display_pairs SET snapshot_json=?,updated_at=? WHERE id=? AND organization_id=? AND actor_id=? AND auth_session_id=? AND revoked_at IS NULL AND expires_at>?
  AND EXISTS(SELECT 1 FROM register_sessions s WHERE s.id=display_pairs.shift_id AND s.organization_id=display_pairs.organization_id AND s.closed_at IS NULL)`).bind(JSON.stringify(snapshot),now(),id,p.organizationId,p.userId,p.sessionId,now()).run();
 if(!result.meta.changes)fail('NOT_FOUND','Pairing ended.',404);
 return c.json(asData({updated:true}));
});
displayPairs.post('/display-pairs/:id/revoke',async c=>{
 const p=requirePermission(c,'register:open');
 await c.env.DB.prepare('UPDATE display_pairs SET revoked_at=?,snapshot_json=NULL WHERE id=? AND organization_id=? AND actor_id=? AND auth_session_id=? AND revoked_at IS NULL').bind(now(),c.req.param('id'),p.organizationId,p.userId,p.sessionId).run();
 return c.json(asData({revoked:true}));
});
publicDisplays.post('/display-pairs/view',async c=>{
 const body=parseBody(await jsonBody(c),z.object({token:z.string().regex(/^[a-f0-9]{64}$/)}));
 const row=await c.env.DB.prepare(`SELECT d.snapshot_json AS snapshotJson,d.updated_at AS updatedAt FROM display_pairs d
 JOIN register_sessions s ON s.id=d.shift_id AND s.organization_id=d.organization_id
 JOIN auth_sessions a ON a.id=d.auth_session_id AND a.organization_id=d.organization_id AND a.user_id=d.actor_id
 JOIN memberships m ON m.organization_id=d.organization_id AND m.user_id=d.actor_id
 WHERE d.token_hash=? AND d.expires_at>? AND d.revoked_at IS NULL AND s.closed_at IS NULL AND a.revoked_at IS NULL AND a.expires_at>? AND m.status='active' AND m.role IN ('owner','manager','cashier')`).bind(await sha256(body.token),now(),now()).first<{snapshotJson:string|null;updatedAt:number|null}>();
 if(!row)fail('NOT_FOUND','Display pairing unavailable.',404);
 c.header('X-Robots-Tag','noindex, nofollow, noarchive');
 return c.json(asData(row!.snapshotJson&&row!.updatedAt&&now()-row!.updatedAt<12?JSON.parse(row!.snapshotJson):idle));
});

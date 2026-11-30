import { Hono } from 'hono';
import { currencyMinorDigits } from '@storefront/domain';
import { z } from 'zod';
import type { AppEnv } from './types';
import { apiId,now,asData,fail,jsonBody,parseBody,principal,requirePermission,sqlError } from './types';
import { PASSWORD_KEY_PATTERN,hashCredential,verifyCredential,issueSession,applySessionCookie,clearSessionCookie,throttle,authenticated,requireOrigin,randomToken,sha256,pepper } from './security';
import { emailToken,consumeToken,sendEmail,frontendLink } from './email';
const auth=new Hono<AppEnv>();
const email=z.string().email().max(254).transform(s=>s.trim().toLowerCase());
// Exactly one credential form: `passwordKey` (browser-stretched, required outside development) or raw `password` (development tests only).
const passwordKey=z.string().regex(PASSWORD_KEY_PATTERN);
const oneCredential=<T extends {password?:string|undefined;passwordKey?:string|undefined}>(v:T)=>(v.password===undefined)!==(v.passwordKey===undefined);
const credentialMessage={message:'Provide passwordKey.'};
const loginInput=z.object({email,password:z.string().min(1).max(256).optional(),passwordKey:passwordKey.optional()}).refine(oneCredential,credentialMessage);
const registerInput=z.object({email,password:z.string().min(12).max(256).optional(),passwordKey:passwordKey.optional(),organizationName:z.string().trim().min(2).max(120),storeName:z.string().trim().min(2).max(120),currency:z.string().regex(/^[A-Z]{3}$/).default('INR')}).refine(oneCredential,credentialMessage);
auth.post('/auth/register',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),registerInput);
 try{currencyMinorDigits(body.currency);}catch{fail('UNSUPPORTED_CURRENCY','This currency or minor-unit scale is not yet supported.',422);}
 await throttle(c,'signup',c.req.header('cf-connecting-ip')??'unknown',6);
 if(c.env.APP_ENV!=='development' && (!c.env.RESEND_API_KEY||!c.env.EMAIL_FROM||!c.env.APP_BASE_URL?.startsWith('https://')))
  fail('REGISTRATION_DISABLED','Email verification is not configured. Registration is unavailable.',503);
 const uid=apiId(),org=apiId(),store=apiId(),reg=apiId(),ts=now(),hash=await hashCredential(c,body);
 const passwordExists=await c.env.DB.prepare('SELECT 1 AS n FROM users WHERE email=?').bind(body.email).first();
 if(passwordExists)return fail('ALREADY_REGISTERED','This email address is already registered.',409);
 try{
  await c.env.DB.batch([
   c.env.DB.prepare('INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,?)').bind(uid,body.email,hash,ts),
   c.env.DB.prepare('INSERT INTO organizations(id,name,currency,created_at) VALUES(?,?,?,?)').bind(org,body.organizationName,body.currency,ts),
   c.env.DB.prepare('INSERT INTO memberships(organization_id,user_id,role) VALUES(?,?,?)').bind(org,uid,'owner'),
   c.env.DB.prepare('INSERT INTO stores(id,organization_id,name,timezone,created_at) VALUES(?,?,?,?,?)').bind(store,org,body.storeName,'Asia/Kolkata',ts),
   c.env.DB.prepare('INSERT INTO registers(id,organization_id,store_id,name) VALUES(?,?,?,?)').bind(reg,org,store,'Register 01'),
   c.env.DB.prepare('INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES(?,?,?,?,?,?)').bind(org,'free',1,1,500,ts)
  ]);
 }catch(err){sqlError(err);}
 if(c.env.APP_ENV!=='development'){
  // Production accounts must confirm ownership before a session is granted.
  const token=await emailToken(c,uid,'verify');
  await sendEmail(c,body.email,'Verify your Storefront email',frontendLink(c,'verify',token,body.email));
  return c.json(asData({verificationRequired:true,email:body.email}),202);
 }
 const session=await issueSession(c,uid,org);applySessionCookie(c,session.token);
 return c.json(asData({id:uid,email:body.email,organizationId:org,storeId:store,registerId:reg,role:'owner',csrfToken:session.csrfToken}),201);
});
auth.post('/auth/login',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),loginInput);
 const ip=c.req.header('cf-connecting-ip')??'unknown';
 await throttle(c,'signin',ip+':'+body.email,8);
 const row=await c.env.DB.prepare(`SELECT u.id,u.email,u.password_hash,u.email_verified_at AS emailVerifiedAt,m.organization_id,m.role FROM users u
 LEFT JOIN memberships m ON m.user_id=u.id WHERE u.email=? ORDER BY m.organization_id LIMIT 1`)
 .bind(body.email).first<{id:string;email:string;password_hash:string|null;emailVerifiedAt:number|null;organization_id:string|null;role:string|null}>();
 if(!row?.password_hash || !row.organization_id || !await verifyCredential(c,body,row.password_hash))
  return fail('INVALID_CREDENTIALS','Invalid email address or password.',401);
 if(c.env.APP_ENV!=='development'&&!row.emailVerifiedAt)fail('EMAIL_UNVERIFIED','Please verify your email before signing in.',403);
 const session=await issueSession(c,row.id,row.organization_id);applySessionCookie(c,session.token);
 return c.json(asData({id:row.id,email:row.email,organizationId:row.organization_id,role:row.role,csrfToken:session.csrfToken}));
});

auth.post('/auth/verification/resend',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),z.object({email}));
 await throttle(c,'resend',body.email+':'+(c.req.header('cf-connecting-ip')??'unknown'),4);
 const row=await c.env.DB.prepare('SELECT id,email_verified_at AS verified FROM users WHERE email=?').bind(body.email).first<{id:string;verified:number|null}>();
 if(row&&!row.verified&&c.env.APP_ENV!=='development'){
  const token=await emailToken(c,row.id,'verify');
  await sendEmail(c,body.email,'Verify your Storefront email',frontendLink(c,'verify',token,body.email));
 }
 return c.json(asData({sent:true}),202);
});
auth.post('/auth/verify-email',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),z.object({email,token:z.string().min(30).max(256)}));
 await throttle(c,'verify',body.email+':'+(c.req.header('cf-connecting-ip')??'unknown'),8);
 const userId=await consumeToken(c,body.email,'verify',body.token);
 await c.env.DB.prepare('UPDATE users SET email_verified_at=? WHERE id=?').bind(now(),userId).run();
 return c.json(asData({verified:true}));
});
auth.post('/auth/forgot-password',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),z.object({email}));
 await throttle(c,'forgot',body.email+':'+(c.req.header('cf-connecting-ip')??'unknown'),5);
 const row=await c.env.DB.prepare('SELECT id FROM users WHERE email=?').bind(body.email).first<{id:string}>();
 if(row && c.env.APP_ENV!=='development'){
  const token=await emailToken(c,row.id,'reset');
  try{await sendEmail(c,body.email,'Reset your Storefront password',frontendLink(c,'reset',token,body.email));}catch{ /* Never reveal account existence through mail errors. */ }
 }
 return c.json(asData({sent:true}),202);
});
auth.post('/auth/reset-password',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),z.object({email,token:z.string().min(30).max(256),newPassword:z.string().min(12).max(256).optional(),newPasswordKey:passwordKey.optional()}).refine(v=>(v.newPassword===undefined)!==(v.newPasswordKey===undefined),credentialMessage));
 await throttle(c,'reset',body.email+':'+(c.req.header('cf-connecting-ip')??'unknown'),6);
 const hash=await hashCredential(c,{password:body.newPassword,passwordKey:body.newPasswordKey});
 const userId=await consumeToken(c,body.email,'reset',body.token);
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(hash,userId),
  c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL').bind(now(),userId)
 ]);
 return c.json(asData({reset:true}));
});


auth.post('/auth/invitations/accept',async c=>{
 requireOrigin(c);
 const body=parseBody(await jsonBody(c),z.object({email,token:z.string().min(30).max(256),password:z.string().min(12).max(256).optional(),passwordKey:passwordKey.optional()}).refine(oneCredential,credentialMessage));
 await throttle(c,'accept-invite',body.email+':'+(c.req.header('cf-connecting-ip')??'unknown'),6);
 const tokenHash=await sha256(pepper(c)+':invite:'+body.token);
 const invite=await c.env.DB.prepare(`SELECT id,organization_id AS organizationId,role FROM team_invitations
 WHERE token_hash=? AND email=? AND accepted_at IS NULL AND expires_at>? LIMIT 1`)
  .bind(tokenHash,body.email,now()).first<{id:string;organizationId:string;role:'manager'|'cashier'|'inventory'}>();
 if(!invite)fail('INVALID_INVITATION','Invite is invalid or expired.',422);
 const existing=await c.env.DB.prepare('SELECT id,password_hash AS passwordHash FROM users WHERE email=?').bind(body.email)
 .first<{id:string;passwordHash:string|null}>();
 let userId=existing?.id??apiId();
 let hash:string|undefined;
 if(existing){
  if(!existing.passwordHash||!await verifyCredential(c,body,existing.passwordHash))fail('INVALID_CREDENTIALS','Existing users must enter their correct password.',401);
 }else{
  hash=await hashCredential(c,body);
 }
 const timestamp=now();
 const stmts:D1PreparedStatement[]=[];
 if(!existing)stmts.push(c.env.DB.prepare('INSERT INTO users(id,email,password_hash,email_verified_at,created_at) VALUES(?,?,?,?,?)')
  .bind(userId,body.email,hash,timestamp,timestamp));
 stmts.push(c.env.DB.prepare('INSERT INTO memberships(organization_id,user_id,role) VALUES(?,?,?)')
  .bind(invite.organizationId,userId,invite.role));
 stmts.push(c.env.DB.prepare('UPDATE team_invitations SET accepted_at=? WHERE id=? AND accepted_at IS NULL AND expires_at>?')
  .bind(timestamp,invite.id,timestamp));
 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
  .bind(apiId(),invite.organizationId,userId,'team.invitation_accepted',invite.id,timestamp));
 try{await c.env.DB.batch(stmts);}catch(err){sqlError(err);}
 const session=await issueSession(c,userId,invite.organizationId);applySessionCookie(c,session.token);
 return c.json(asData({id:userId,organizationId:invite.organizationId,role:invite.role,csrfToken:session.csrfToken}),201);
});

// Mount middleware only on this module's protected paths.
// A catch-all here would unintentionally intercept the public WooCommerce webhook in the root router.
for(const route of ['/auth/me','/auth/logout','/auth/select-organization','/organization','/stores*','/registers*','/team*'])
 auth.use(route,authenticated);
auth.get('/auth/me',async c=>{
 const p=principal(c);
 const verified=await c.env.DB.prepare('SELECT email_verified_at AS verifiedAt FROM users WHERE id=?').bind(p.userId).first<{verifiedAt:number|null}>();
 const memberships=await c.env.DB.prepare(`SELECT m.organization_id AS organizationId,o.name,m.role FROM memberships m
 JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=? ORDER BY o.created_at`).bind(p.userId).all();
 return c.json(asData({id:p.userId,email:p.email,emailVerified:!!verified?.verifiedAt,organizationId:p.organizationId,role:p.role,csrfToken:p.csrfToken,organizations:memberships.results}));
});
auth.post('/auth/logout',async c=>{
 await c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE id=?').bind(now(),principal(c).sessionId).run();
 clearSessionCookie(c);return c.json(asData({success:true}));
});
auth.post('/auth/select-organization',async c=>{
 const p=principal(c);const body=parseBody(await jsonBody(c),z.object({organizationId:z.string().uuid()}));
 const membership=await c.env.DB.prepare('SELECT 1 AS ok FROM memberships WHERE organization_id=? AND user_id=?').bind(body.organizationId,p.userId).first();
 if(!membership)return fail('FORBIDDEN','You are not a member of this organization.',403);
 await c.env.DB.prepare('UPDATE auth_sessions SET organization_id=?,csrf_token=? WHERE id=?').bind(body.organizationId,crypto.randomUUID(),p.sessionId).run();
 const session=await c.env.DB.prepare('SELECT csrf_token FROM auth_sessions WHERE id=?').bind(p.sessionId).first<{csrf_token:string}>();
 return c.json(asData({organizationId:body.organizationId,csrfToken:session?.csrf_token}));
});
auth.get('/organization',async c=>{
 const p=principal(c),org=await c.env.DB.prepare('SELECT id,name,currency,created_at AS createdAt FROM organizations WHERE id=?').bind(p.organizationId).first();
 return c.json(asData(org));
});
auth.patch('/organization',async c=>{
 const p=requirePermission(c,'members:manage');
 const body=parseBody(await jsonBody(c),z.object({name:z.string().trim().min(2).max(120)}));
 await c.env.DB.prepare('UPDATE organizations SET name=? WHERE id=?').bind(body.name,p.organizationId).run();
 return c.json(asData({id:p.organizationId,name:body.name}));
});
auth.get('/stores',async c=>{
 const p=principal(c),r=await c.env.DB.prepare('SELECT id,name,timezone,created_at AS createdAt FROM stores WHERE organization_id=? ORDER BY created_at').bind(p.organizationId).all();
 return c.json(asData(r.results));
});
auth.post('/stores',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({name:z.string().min(2).max(120),timezone:z.string().min(3).max(80).default('Asia/Kolkata')}));
 const quota=await c.env.DB.prepare('SELECT max_stores AS limitStores FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{limitStores:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM stores WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)>=(quota?.limitStores??1))fail('PLAN_LIMIT','Store limit reached for this plan.',403);
 const id=apiId();await c.env.DB.prepare('INSERT INTO stores(id,organization_id,name,timezone,created_at) VALUES(?,?,?,?,?)').bind(id,p.organizationId,body.name,body.timezone,now()).run();
 return c.json(asData({id,...body}),201);
});
auth.patch('/stores/:id',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({name:z.string().min(2).max(120)}));
 const result=await c.env.DB.prepare('UPDATE stores SET name=? WHERE id=? AND organization_id=?').bind(body.name,c.req.param('id'),p.organizationId).run();
 if(!result.meta.changes)return fail('NOT_FOUND','Store not found.',404);
 return c.json(asData({id:c.req.param('id'),name:body.name}));
});
auth.get('/registers',async c=>{
 const p=principal(c);const r=await c.env.DB.prepare('SELECT id,store_id AS storeId,name FROM registers WHERE organization_id=? ORDER BY name').bind(p.organizationId).all();
 return c.json(asData(r.results));
});
auth.post('/registers',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({storeId:z.string().uuid(),name:z.string().min(2).max(100)}));
 const store=await c.env.DB.prepare('SELECT 1 AS ok FROM stores WHERE id=? AND organization_id=?').bind(body.storeId,p.organizationId).first();
 if(!store)return fail('NOT_FOUND','Store not found.',404);
 const quota=await c.env.DB.prepare('SELECT max_registers AS limitRegisters FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{limitRegisters:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM registers WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)>=(quota?.limitRegisters??1))fail('PLAN_LIMIT','Register limit reached for this plan.',403);
 const id=apiId();await c.env.DB.prepare('INSERT INTO registers(id,organization_id,store_id,name) VALUES(?,?,?,?)').bind(id,p.organizationId,body.storeId,body.name).run();
 return c.json(asData({id,...body}),201);
});
auth.get('/team',async c=>{
 const p=requirePermission(c,'members:manage');const rows=await c.env.DB.prepare(`SELECT u.id,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id
 WHERE m.organization_id=? ORDER BY u.email`).bind(p.organizationId).all();
 return c.json(asData(rows.results));
});

auth.post('/team/invitations',async c=>{
 const p=requirePermission(c,'members:manage');
 const body=parseBody(await jsonBody(c),z.object({email,role:z.enum(['manager','cashier','inventory'])}));
 if(p.role==='manager'&&body.role==='manager')fail('FORBIDDEN','Only owners may invite managers.',403);
 if(c.env.APP_ENV!=='development'&&(!c.env.RESEND_API_KEY||!c.env.EMAIL_FROM||!c.env.APP_BASE_URL?.startsWith('https://')))
  fail('MAIL_NOT_CONFIGURED','Team invitations require a transactional email provider.',503);
 const member=await c.env.DB.prepare('SELECT 1 FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=? AND m.organization_id=?')
  .bind(body.email,p.organizationId).first();
 if(member)fail('ALREADY_MEMBER','This person is already a member.',409);
 const token=randomToken(),hash=await sha256(pepper(c)+':invite:'+token),inviteId=apiId();
 try{await c.env.DB.prepare('INSERT INTO team_invitations(id,organization_id,inviter_id,email,role,token_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)')
  .bind(inviteId,p.organizationId,p.userId,body.email,body.role,hash,now(),now()+7*86400).run();}catch(err){sqlError(err);}
 if(c.env.APP_ENV!=='development'){
  const url=new URL('/accept-invitation',c.env.APP_BASE_URL);
  url.searchParams.set('token',token);url.searchParams.set('email',body.email);
  await sendEmail(c,body.email,'Invitation to Storefront',url.href);
  return c.json(asData({id:inviteId,email:body.email,role:body.role,expiresInDays:7}),201);
 }
 // Local testing only; never expose invitation secrets in production responses.
 return c.json(asData({id:inviteId,email:body.email,role:body.role,devInvitationToken:token}),201);
});
auth.get('/team/invitations',async c=>{
 const p=requirePermission(c,'members:manage');
 const rows=await c.env.DB.prepare(`SELECT id,email,role,created_at AS createdAt,expires_at AS expiresAt,
 accepted_at AS acceptedAt FROM team_invitations WHERE organization_id=? ORDER BY created_at DESC LIMIT 100`)
 .bind(p.organizationId).all();
 return c.json(asData(rows.results));
});
auth.patch('/team/:id',async c=>{
 const p=requirePermission(c,'members:manage');
 const body=parseBody(await jsonBody(c),z.object({role:z.enum(['manager','cashier','inventory'])}));
 if(body.role==='manager'&&p.role!=='owner')fail('FORBIDDEN','Only owners may appoint managers.',403);
 const target=await c.env.DB.prepare('SELECT role FROM memberships WHERE organization_id=? AND user_id=?')
  .bind(p.organizationId,c.req.param('id')).first<{role:string}>();
 if(!target)fail('NOT_FOUND','Team member not found.',404);
 if(target.role==='owner')fail('PROTECTED_OWNER','Organization owners cannot be modified through this route.',403);
 if(target.role==='manager'&&p.role!=='owner')fail('FORBIDDEN','Only owners may modify managers.',403);
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE memberships SET role=? WHERE organization_id=? AND user_id=?')
   .bind(body.role,p.organizationId,c.req.param('id')),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'team.role_changed',c.req.param('id'),JSON.stringify(body),now())
 ]);
 return c.json(asData({userId:c.req.param('id'),role:body.role}));
});
auth.delete('/team/:id',async c=>{
 const p=requirePermission(c,'members:manage');
 const target=await c.env.DB.prepare('SELECT role FROM memberships WHERE organization_id=? AND user_id=?')
  .bind(p.organizationId,c.req.param('id')).first<{role:string}>();
 if(!target)fail('NOT_FOUND','Team member not found.',404);
 if(target.role==='owner')fail('PROTECTED_OWNER','Organization owner cannot be removed.',403);
 if(target.role==='manager'&&p.role!=='owner')fail('FORBIDDEN','Only an owner may remove managers.',403);
 await c.env.DB.batch([
  c.env.DB.prepare('DELETE FROM memberships WHERE organization_id=? AND user_id=?').bind(p.organizationId,c.req.param('id')),
  c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE organization_id=? AND user_id=? AND revoked_at IS NULL')
   .bind(now(),p.organizationId,c.req.param('id')),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'team.member_removed',c.req.param('id'),now())
 ]);
 return c.json(asData({removed:true,userId:c.req.param('id')}));
});

export default auth;

import { barcodeValueSchema, receiptTemplateSchema, storeContactSchema } from '@storefront/contracts';
import { receiptSettings } from './receipt-presentation';
import { Hono } from 'hono';
import { currencyMinorDigits, normalizeStoreCode } from '@storefront/domain';
import { z } from 'zod';
import type { AppEnv } from './types';
import { apiId,now,asData,fail,jsonBody,pageLimit,parseBody,principal,requirePermission,sqlError } from './types';
import { PASSWORD_KEY_PATTERN,hashCredential,verifyCredential,hashPin,verifyPin,issueSession,applySessionCookie,clearSessionCookie,throttle,authenticated,requireOrigin,randomToken,sha256,pepper } from './security';
import { emailToken,consumeToken,sendEmail,sendEmailInBackground,frontendLink,mailConfigured } from './email';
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
 if(c.env.APP_ENV!=='development' && !mailConfigured(c.env))
  fail('REGISTRATION_DISABLED','Email verification is not configured. Registration is unavailable.',503);
 const uid=apiId(),org=apiId(),store=apiId(),reg=apiId(),ts=now(),hash=await hashCredential(c,body);
 // The unique users.email index arbitrates concurrent signups in the same batch.
 try{
  await c.env.DB.batch([
   c.env.DB.prepare('INSERT INTO users(id,email,password_hash,created_at) VALUES(?,?,?,?)').bind(uid,body.email,hash,ts),
   c.env.DB.prepare('INSERT INTO organizations(id,name,currency,created_at) VALUES(?,?,?,?)').bind(org,body.organizationName,body.currency,ts),
   c.env.DB.prepare('INSERT INTO memberships(organization_id,user_id,role) VALUES(?,?,?)').bind(org,uid,'owner'),
   c.env.DB.prepare('INSERT INTO stores(id,organization_id,name,timezone,code,created_at) VALUES(?,?,?,?,?,?)').bind(store,org,body.storeName,'Asia/Kolkata',normalizeStoreCode(null,body.storeName),ts),
   c.env.DB.prepare('INSERT INTO registers(id,organization_id,store_id,name) VALUES(?,?,?,?)').bind(reg,org,store,'Register 01'),
   c.env.DB.prepare('INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES(?,?,?,?,?,?)').bind(org,'free',1,1,500,ts)
  ]);
 }catch(err){
  if(String(err).includes('UNIQUE constraint failed: users.email'))
   return fail('ALREADY_REGISTERED','This email address is already registered.',409);
  sqlError(err);
 }
 if(c.env.APP_ENV!=='development'){
  // Production accounts must confirm ownership before a session is granted.
  // The account exists once the batch above commits. A slow or failing mail server must not turn signup into an error:
  // deliver in the background; the user can request another link with /auth/verification/resend.
  const token=await emailToken(c,uid,'verify');
  sendEmailInBackground(c,body.email,'Verify your Storefront email',frontendLink(c,'verify',token,body.email));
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
 const row=await c.env.DB.prepare(`SELECT u.id,u.email,u.password_hash,u.email_verified_at AS emailVerifiedAt,m.organization_id,m.role,m.status FROM users u
 LEFT JOIN memberships m ON m.user_id=u.id WHERE u.email=? ORDER BY m.status='active' DESC, m.organization_id LIMIT 1`)
 .bind(body.email).first<{id:string;email:string;password_hash:string|null;emailVerifiedAt:number|null;organization_id:string|null;role:string|null;status:string|null}>();
 if(!row?.password_hash || !row.organization_id || !await verifyCredential(c,body,row.password_hash))
  return fail('INVALID_CREDENTIALS','Invalid email address or password.',401);
 if(row.status!=='active')return fail('ACCOUNT_DISABLED','Your access to this business has been disabled.',403);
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
  sendEmailInBackground(c,body.email,'Verify your Storefront email',frontendLink(c,'verify',token,body.email));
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
for(const route of ['/auth/me','/auth/logout','/auth/select-organization','/auth/pin-switch','/auth/manager-override','/organization','/stores*','/registers*','/team*','/audit-log'])
 auth.use(route,authenticated);
auth.get('/auth/me',async c=>{
 const p=principal(c);
 const verified=await c.env.DB.prepare('SELECT u.email_verified_at AS verifiedAt,o.receipt_template AS raw FROM users u JOIN organizations o ON o.id=? WHERE u.id=?').bind(p.organizationId,p.userId).first<{verifiedAt:number|null;raw:string|null}>();
 const memberships=await c.env.DB.prepare(`SELECT m.organization_id AS organizationId,o.name,m.role FROM memberships m
 JOIN organizations o ON o.id=m.organization_id WHERE m.user_id=? AND m.status='active' ORDER BY o.created_at`).bind(p.userId).all();
 return c.json(asData({id:p.userId,email:p.email,emailVerified:!!verified?.verifiedAt,organizationId:p.organizationId,role:p.role,csrfToken:p.csrfToken,organizations:memberships.results,...receiptSettings(verified?.raw??null)}));
});
auth.post('/auth/logout',async c=>{
 await c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE id=?').bind(now(),principal(c).sessionId).run();
 clearSessionCookie(c);return c.json(asData({success:true}));
});
auth.post('/auth/select-organization',async c=>{
 const p=principal(c);const body=parseBody(await jsonBody(c),z.object({organizationId:z.string().uuid()}));
 const membership=await c.env.DB.prepare("SELECT 1 AS ok FROM memberships WHERE organization_id=? AND user_id=? AND status='active'").bind(body.organizationId,p.userId).first();
 if(!membership)return fail('FORBIDDEN','You are not a member of this organization.',403);
 await c.env.DB.prepare('UPDATE auth_sessions SET organization_id=?,csrf_token=? WHERE id=?').bind(body.organizationId,crypto.randomUUID(),p.sessionId).run();
 const session=await c.env.DB.prepare('SELECT csrf_token FROM auth_sessions WHERE id=?').bind(p.sessionId).first<{csrf_token:string}>();
 return c.json(asData({organizationId:body.organizationId,csrfToken:session?.csrf_token}));
});
const pinPattern=/^\d{4,6}$/;
auth.post('/auth/pin-switch',async c=>{
 const p=principal(c);
 const body=parseBody(await jsonBody(c),z.object({userId:z.string().uuid(),pin:z.string().regex(pinPattern)}));
 const ip=c.req.header('cf-connecting-ip')??'unknown';
 await throttle(c,'pin-switch',`${p.organizationId}:${ip}:${body.userId}`,6);
 const member=await c.env.DB.prepare(`SELECT m.user_id AS userId,m.role,m.pin_hash AS pinHash,u.email
  FROM memberships m JOIN users u ON u.id=m.user_id
  WHERE m.organization_id=? AND m.user_id=? AND m.status='active'`).bind(p.organizationId,body.userId).first<{userId:string;role:string;pinHash:string|null;email:string}>();
 if(!member||!await verifyPin(c,member.userId,p.organizationId,body.pin,member.pinHash))
  return fail('INVALID_PIN','Incorrect staff PIN.',401);
 const nextCsrf=randomToken(),ts=now();
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE auth_sessions SET user_id=?,csrf_token=? WHERE id=? AND organization_id=?')
   .bind(member.userId,nextCsrf,p.sessionId,p.organizationId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,member.userId,'auth.pin_switched',member.userId,JSON.stringify({previousUserId:p.userId}),ts)
 ]);
 return c.json(asData({id:member.userId,email:member.email,organizationId:p.organizationId,role:member.role,csrfToken:nextCsrf}));
});
auth.post('/auth/manager-override',async c=>{
 const p=principal(c);
 const body=parseBody(await jsonBody(c),z.object({
  action:z.enum(['discount','refund','drawer_open','barcode_link']),
  variantId:z.string().uuid().optional(),barcode:barcodeValueSchema.optional(),
  registerSessionId:z.string().uuid().optional(),
  managerUserId:z.string().uuid().optional(),
  pin:z.string().regex(pinPattern).optional(),
  email:email.optional(),
  password:z.string().min(1).max(256).optional(),
  passwordKey:passwordKey.optional()
 }));
 const ip=c.req.header('cf-connecting-ip')??'unknown';
 await throttle(c,'override',`${p.organizationId}:${ip}`,8);
 if(body.registerSessionId){
  const s=await c.env.DB.prepare('SELECT 1 FROM register_sessions WHERE id=? AND organization_id=? AND closed_at IS NULL')
   .bind(body.registerSessionId,p.organizationId).first();
  if(!s)fail('SESSION_CLOSED','Register session is not open.',409);
 }
 type ManagerRow={userId:string;role:string;pinHash:string|null;passwordHash:string|null};
 let mgr:ManagerRow|null=null;
 if(body.managerUserId&&body.pin){
  mgr=await c.env.DB.prepare(`SELECT m.user_id AS userId,m.role,m.pin_hash AS pinHash,u.password_hash AS passwordHash
   FROM memberships m JOIN users u ON u.id=m.user_id
   WHERE m.organization_id=? AND m.user_id=? AND m.status='active' AND m.role IN ('owner','manager')`)
   .bind(p.organizationId,body.managerUserId).first<ManagerRow>();
  if(!mgr||!await verifyPin(c,mgr.userId,p.organizationId,body.pin,mgr.pinHash))
   return fail('INVALID_CREDENTIALS','Invalid manager PIN.',401);
 }else if(body.email&&(body.passwordKey||body.password)){
  mgr=await c.env.DB.prepare(`SELECT m.user_id AS userId,m.role,m.pin_hash AS pinHash,u.password_hash AS passwordHash
   FROM memberships m JOIN users u ON u.id=m.user_id
   WHERE m.organization_id=? AND u.email=? AND m.status='active' AND m.role IN ('owner','manager')`)
   .bind(p.organizationId,body.email).first<ManagerRow>();
  if(!mgr?.passwordHash||!await verifyCredential(c,{password:body.password,passwordKey:body.passwordKey},mgr.passwordHash))
   return fail('INVALID_CREDENTIALS','Invalid manager credentials.',401);
 }else{
  return fail('VALIDATION_ERROR','Provide manager PIN or credentials.',422);
 }
 const rawToken=randomToken(),tokenHash=await sha256(pepper(c)+':override:'+rawToken);
 const idValue=apiId(),ts=now(),expiresAt=ts+180;
 if(body.action==='barcode_link'){
  if(p.role!=='cashier'||body.registerSessionId!==undefined||!body.variantId||!body.barcode)
   fail('VALIDATION_ERROR','Barcode approval needs a cashier, variant and exact barcode.',422);
  const variant=await c.env.DB.prepare(`SELECT 1 FROM variants v JOIN products pr
   ON pr.id=v.product_id AND pr.organization_id=v.organization_id
   WHERE v.id=? AND v.organization_id=? AND pr.status='active'`).bind(body.variantId,p.organizationId).first();
  if(!variant)fail('NOT_FOUND','Active variant not found.',404);
  await c.env.DB.batch([
   c.env.DB.prepare('DELETE FROM barcode_link_grants WHERE organization_id=? AND expires_at<=?').bind(p.organizationId,ts),
   c.env.DB.prepare(`INSERT INTO barcode_link_grants(token_hash,organization_id,manager_id,actor_id,auth_session_id,variant_id,barcode,expires_at)
    VALUES(?,?,?,?,?,?,?,?)`).bind(tokenHash,p.organizationId,mgr.userId,p.userId,p.sessionId,body.variantId,body.barcode,expiresAt),
   c.env.DB.prepare(`INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
    VALUES(?,?,?,'auth.barcode_link_approved',?,?,?)`).bind(idValue,p.organizationId,mgr.userId,body.variantId,JSON.stringify({actorId:p.userId,barcode:body.barcode}),ts)
  ]);
  return c.json(asData({overrideToken:rawToken,managerId:mgr.userId,expiresAt}),201);
 }
 await c.env.DB.batch([
  c.env.DB.prepare('INSERT INTO override_tokens(id,organization_id,manager_id,action,register_session_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)')
   .bind(idValue,p.organizationId,mgr.userId,body.action,body.registerSessionId??null,tokenHash,expiresAt,ts),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,mgr.userId,'auth.manager_override_issued',p.userId,JSON.stringify({action:body.action,registerSessionId:body.registerSessionId??null}),ts)
 ]);
 return c.json(asData({overrideToken:rawToken,managerId:mgr.userId,expiresAt}),201);
});
auth.get('/organization',async c=>{
 const p=principal(c),org=await c.env.DB.prepare(`SELECT id,name,currency,default_tax_rate_bps AS defaultTaxRateBps,
  tax_inclusive AS taxInclusive,cash_rounding_minor AS cashRoundingMinor,receipt_header AS receiptHeader,
  receipt_footer AS receiptFooter,tax_id AS taxId,fiscal_year_start_month AS fiscalYearStartMonth,
  receipt_template AS raw,created_at AS createdAt FROM organizations WHERE id=?`).bind(p.organizationId).first<Record<string,unknown> & {raw:string|null}>();
 if(!org)fail('NOT_FOUND','Organization not found.',404);
 const {raw,...profile}=org;
 return c.json(asData({...profile,...receiptSettings(raw),taxInclusive:Boolean(profile.taxInclusive)}));
});
auth.patch('/organization',async c=>{
 const p=requirePermission(c,'members:manage');
 const body=parseBody(await jsonBody(c),z.object({
  name:z.string().trim().min(2).max(120).optional(),
  defaultTaxRateBps:z.number().int().min(0).max(10000).optional(),
  taxInclusive:z.boolean().optional(),
  cashRoundingMinor:z.number().int().min(0).max(10000).optional(),
  receiptTemplate:receiptTemplateSchema.nullish(),
  receiptHeader:z.string().trim().max(240).nullish(),
  receiptFooter:z.string().trim().max(400).nullish(),
  taxId:z.string().trim().max(40).nullish(),
  fiscalYearStartMonth:z.number().int().min(1).max(12).optional()
 }));
 if(body.receiptTemplate?.logoAssetId){
  const asset=await c.env.DB.prepare('SELECT 1 FROM media_assets WHERE id=? AND organization_id=?')
    .bind(body.receiptTemplate.logoAssetId,p.organizationId).first();
  if(!asset)fail('NOT_FOUND','Media asset not found.',404);
 }
 const cur=await c.env.DB.prepare(`SELECT id,name,currency,default_tax_rate_bps AS defaultTaxRateBps,
  tax_inclusive AS taxInclusive,cash_rounding_minor AS cashRoundingMinor,receipt_header AS receiptHeader,
  receipt_footer AS receiptFooter,tax_id AS taxId,fiscal_year_start_month AS fiscalYearStartMonth
  FROM organizations WHERE id=?`).bind(p.organizationId).first<{
  id:string;name:string;currency:string;defaultTaxRateBps:number;taxInclusive:number;
  cashRoundingMinor:number;receiptHeader:string|null;receiptFooter:string|null;taxId:string|null;fiscalYearStartMonth:number
 }>();
 if(!cur)fail('NOT_FOUND','Organization not found.',404);
 const next={
  name:body.name??cur!.name,
  defaultTaxRateBps:body.defaultTaxRateBps??cur!.defaultTaxRateBps,
  taxInclusive:body.taxInclusive===undefined?Boolean(cur!.taxInclusive):body.taxInclusive,
  cashRoundingMinor:body.cashRoundingMinor??cur!.cashRoundingMinor,
  receiptHeader:body.receiptHeader===undefined?cur!.receiptHeader:(body.receiptHeader||null),
  receiptFooter:body.receiptFooter===undefined?cur!.receiptFooter:(body.receiptFooter||null),
  taxId:body.taxId===undefined?cur!.taxId:(body.taxId||null),
  fiscalYearStartMonth:body.fiscalYearStartMonth??cur!.fiscalYearStartMonth
 };
 await c.env.DB.batch([
  c.env.DB.prepare(`UPDATE organizations SET name=?,default_tax_rate_bps=?,tax_inclusive=?,
   cash_rounding_minor=?,receipt_header=?,receipt_footer=?,tax_id=?,fiscal_year_start_month=?,
   receipt_template=CASE WHEN ? THEN ? ELSE receipt_template END WHERE id=?`)
   .bind(next.name,next.defaultTaxRateBps,next.taxInclusive?1:0,next.cashRoundingMinor,
    next.receiptHeader,next.receiptFooter,next.taxId,next.fiscalYearStartMonth,
    body.receiptTemplate===undefined?0:1,body.receiptTemplate?JSON.stringify(body.receiptTemplate):null,p.organizationId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'organization.updated',p.organizationId,JSON.stringify({...body,receiptTemplate:body.receiptTemplate?.preset??body.receiptTemplate}),now())
 ]);
 const saved=await c.env.DB.prepare('SELECT receipt_template AS raw FROM organizations WHERE id=?').bind(p.organizationId).first<{raw:string|null}>();
 return c.json(asData({id:p.organizationId,currency:cur!.currency,...next,...receiptSettings(saved?.raw??null)}));
});
auth.get('/stores',async c=>{
 const p=principal(c);
 const scoped=p.role==='owner'||p.role==='manager'?null:await c.env.DB.prepare(
  'SELECT store_id AS storeId FROM membership_stores WHERE organization_id=? AND user_id=?'
 ).bind(p.organizationId,p.userId).all<{storeId:string}>();
 const rows=await c.env.DB.prepare('SELECT id,name,timezone,address,phone,email,website,code,active,created_at AS createdAt FROM stores WHERE organization_id=? ORDER BY created_at').bind(p.organizationId).all<Record<string,unknown>>();
 const allowed=scoped&&scoped.results.length>0?new Set(scoped.results.map(x=>x.storeId)):null;
 const items=rows.results.filter(s=>!allowed||allowed.has(String(s.id))).map(s=>({...s,active:Boolean(s.active)}));
 return c.json(asData(items));
});
auth.post('/stores',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({
  name:z.string().trim().min(2).max(120),
  timezone:z.string().trim().min(3).max(80).default('Asia/Kolkata'),
  ...storeContactSchema.shape,
  address:z.string().trim().max(400).nullish(),
  code:z.string().trim().max(12).nullish()
 }));
 const quota=await c.env.DB.prepare('SELECT max_stores AS limitStores FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{limitStores:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM stores WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)>=(quota?.limitStores??1))fail('PLAN_LIMIT','Store limit reached for this plan.',403);
 const id=apiId(),code=normalizeStoreCode(body.code,body.name);
 const contact={phone:body.phone||null,email:body.email||null,website:body.website||null};
 await c.env.DB.prepare('INSERT INTO stores(id,organization_id,name,timezone,address,code,phone,email,website,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,1,?)')
  .bind(id,p.organizationId,body.name,body.timezone,body.address??null,code,contact.phone,contact.email,contact.website,now()).run();
 return c.json(asData({id,name:body.name,timezone:body.timezone,address:body.address??null,...contact,code,active:true}),201);
});
auth.patch('/stores/:id',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({
  name:z.string().trim().min(2).max(120).optional(),
  timezone:z.string().trim().min(3).max(80).optional(),
  ...storeContactSchema.shape,
  address:z.string().trim().max(400).nullish(),
  code:z.string().trim().max(12).nullish(),
  active:z.boolean().optional()
 }));
 const cur=await c.env.DB.prepare('SELECT id,name,timezone,address,phone,email,website,code,active FROM stores WHERE id=? AND organization_id=?')
  .bind(c.req.param('id'),p.organizationId).first<{id:string;name:string;timezone:string;address:string|null;phone:string|null;email:string|null;website:string|null;code:string|null;active:number}>();
 if(!cur)return fail('NOT_FOUND','Store not found.',404);
 const next={
  name:body.name??cur.name,
  timezone:body.timezone??cur.timezone,
  phone:body.phone===undefined?cur.phone:body.phone||null,
  email:body.email===undefined?cur.email:body.email||null,
  website:body.website===undefined?cur.website:body.website||null,
  address:body.address===undefined?cur.address:(body.address||null),
  code:body.code===undefined?cur.code:normalizeStoreCode(body.code,body.name??cur.name),
  active:body.active===undefined?Boolean(cur.active):body.active
 };
 await c.env.DB.prepare('UPDATE stores SET name=?,timezone=?,address=?,phone=?,email=?,website=?,code=?,active=? WHERE id=? AND organization_id=?')
  .bind(next.name,next.timezone,next.address,next.phone,next.email,next.website,next.code,next.active?1:0,cur.id,p.organizationId).run();
 return c.json(asData({id:cur.id,...next}));
});
auth.get('/registers',async c=>{
 const p=principal(c);const r=await c.env.DB.prepare('SELECT id,store_id AS storeId,name,active FROM registers WHERE organization_id=? ORDER BY name').bind(p.organizationId).all<Record<string,unknown>>();
 return c.json(asData(r.results.map(x=>({...x,active:Boolean(x.active)}))));
});
auth.post('/registers',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({storeId:z.string().uuid(),name:z.string().trim().min(2).max(100)}));
 const store=await c.env.DB.prepare('SELECT 1 AS ok FROM stores WHERE id=? AND organization_id=?').bind(body.storeId,p.organizationId).first();
 if(!store)return fail('NOT_FOUND','Store not found.',404);
 const quota=await c.env.DB.prepare('SELECT max_registers AS limitRegisters FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId).first<{limitRegisters:number}>();
 const count=await c.env.DB.prepare('SELECT COUNT(*) AS used FROM registers WHERE organization_id=?').bind(p.organizationId).first<{used:number}>();
 if((count?.used??0)>=(quota?.limitRegisters??1))fail('PLAN_LIMIT','Register limit reached for this plan.',403);
 const id=apiId();await c.env.DB.prepare('INSERT INTO registers(id,organization_id,store_id,name,active) VALUES(?,?,?,?,1)').bind(id,p.organizationId,body.storeId,body.name).run();
 return c.json(asData({id,...body,active:true}),201);
});
auth.patch('/registers/:id',async c=>{
 const p=requirePermission(c,'members:manage'),body=parseBody(await jsonBody(c),z.object({
  name:z.string().trim().min(2).max(100).optional(),
  active:z.boolean().optional()
 }));
 const cur=await c.env.DB.prepare('SELECT id,store_id AS storeId,name,active FROM registers WHERE id=? AND organization_id=?')
  .bind(c.req.param('id'),p.organizationId).first<{id:string;storeId:string;name:string;active:number}>();
 if(!cur)return fail('NOT_FOUND','Register not found.',404);
 const next={name:body.name??cur.name,active:body.active===undefined?Boolean(cur.active):body.active};
 await c.env.DB.prepare('UPDATE registers SET name=?,active=? WHERE id=? AND organization_id=?')
  .bind(next.name,next.active?1:0,cur.id,p.organizationId).run();
 return c.json(asData({id:cur.id,storeId:cur.storeId,...next}));
});
auth.get('/team/operators',async c=>{
 const p=principal(c);
 const rows=await c.env.DB.prepare(`SELECT u.id,u.email,m.role,(m.pin_hash IS NOT NULL) AS hasPin
  FROM memberships m JOIN users u ON u.id=m.user_id
  WHERE m.organization_id=? AND m.status='active' ORDER BY u.email`).bind(p.organizationId).all<Record<string,unknown>>();
 return c.json(asData(rows.results.map(r=>({...r,hasPin:Boolean(r.hasPin)}))));
});
auth.post('/team/me/pin',async c=>{
 const p=principal(c);
 const body=parseBody(await jsonBody(c),z.object({pin:z.string().regex(pinPattern).nullable()}));
 const hashed=body.pin?await hashPin(c,p.userId,p.organizationId,body.pin):null;
 await c.env.DB.batch([
  c.env.DB.prepare('UPDATE memberships SET pin_hash=? WHERE organization_id=? AND user_id=?')
   .bind(hashed,p.organizationId,p.userId),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,body.pin?'team.pin_set':'team.pin_cleared',p.userId,now())
 ]);
 return c.json(asData({hasPin:Boolean(body.pin)}));
});
auth.get('/team',async c=>{
 const p=requirePermission(c,'members:manage');
 const rows=await c.env.DB.prepare(`SELECT u.id,u.email,m.role,m.status,(m.pin_hash IS NOT NULL) AS hasPin
  FROM memberships m JOIN users u ON u.id=m.user_id
  WHERE m.organization_id=? ORDER BY u.email`).bind(p.organizationId).all<Record<string,unknown>>();
 const storeRows=await c.env.DB.prepare('SELECT user_id AS userId,store_id AS storeId FROM membership_stores WHERE organization_id=?')
  .bind(p.organizationId).all<{userId:string;storeId:string}>();
 const byUser=new Map<string,string[]>();
 for(const s of storeRows.results)byUser.set(s.userId,[...(byUser.get(s.userId)??[]),s.storeId]);
 return c.json(asData(rows.results.map(r=>({...r,hasPin:Boolean(r.hasPin),storeIds:byUser.get(String(r.id))??[]}))));
});

auth.post('/team/invitations',async c=>{
 const p=requirePermission(c,'members:manage');
 const body=parseBody(await jsonBody(c),z.object({email,role:z.enum(['manager','cashier','inventory'])}));
 if(p.role==='manager'&&body.role==='manager')fail('FORBIDDEN','Only owners may invite managers.',403);
 if(c.env.APP_ENV!=='development'&&!mailConfigured(c.env))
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
 const p=requirePermission(c,'members:manage'),targetId=c.req.param('id');
 const body=parseBody(await jsonBody(c),z.object({
  role:z.enum(['manager','cashier','inventory']).optional(),
  status:z.enum(['active','disabled']).optional(),
  storeIds:z.array(z.string().uuid()).max(50).optional(),
  pin:z.string().regex(pinPattern).nullable().optional()
 }));
 if(body.role==='manager'&&p.role!=='owner')fail('FORBIDDEN','Only owners may appoint managers.',403);
 const target=await c.env.DB.prepare('SELECT role,status FROM memberships WHERE organization_id=? AND user_id=?')
  .bind(p.organizationId,targetId).first<{role:string;status:string}>();
 if(!target)fail('NOT_FOUND','Team member not found.',404);
 if(target.role==='owner'&&(body.role!==undefined||body.status==='disabled'))
  fail('PROTECTED_OWNER','Organization owners cannot be modified through this route.',403);
 if(target.role==='manager'&&p.role!=='owner'&&(body.role!==undefined||body.status!==undefined))
  fail('FORBIDDEN','Only owners may modify managers.',403);
 const nextRole=body.role??target.role,nextStatus=body.status??target.status,ts=now();
 const stmts:D1PreparedStatement[]=[
  c.env.DB.prepare('UPDATE memberships SET role=?,status=? WHERE organization_id=? AND user_id=?')
   .bind(nextRole,nextStatus,p.organizationId,targetId)
 ];
 if(body.pin!==undefined){
  const hashed=body.pin?await hashPin(c,targetId,p.organizationId,body.pin):null;
  stmts.push(c.env.DB.prepare('UPDATE memberships SET pin_hash=? WHERE organization_id=? AND user_id=?').bind(hashed,p.organizationId,targetId));
 }
 if(nextStatus==='disabled'){
  stmts.push(c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE organization_id=? AND user_id=? AND revoked_at IS NULL')
   .bind(ts,p.organizationId,targetId));
 }
 if(body.storeIds!==undefined){
  stmts.push(c.env.DB.prepare('DELETE FROM membership_stores WHERE organization_id=? AND user_id=?').bind(p.organizationId,targetId));
  for(const sid of new Set(body.storeIds)){
   const exists=await c.env.DB.prepare('SELECT 1 FROM stores WHERE id=? AND organization_id=?').bind(sid,p.organizationId).first();
   if(!exists)fail('NOT_FOUND','Store not found.',404);
   stmts.push(c.env.DB.prepare('INSERT INTO membership_stores(organization_id,user_id,store_id) VALUES(?,?,?)').bind(p.organizationId,targetId,sid));
  }
 }
 stmts.push(c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
  .bind(apiId(),p.organizationId,p.userId,'team.member_updated',targetId,JSON.stringify({role:nextRole,status:nextStatus,pinChanged:body.pin!==undefined,storeIds:body.storeIds}),ts));
 await c.env.DB.batch(stmts);
 return c.json(asData({userId:targetId,role:nextRole,status:nextStatus}));
});
auth.delete('/team/:id',async c=>{
 const p=requirePermission(c,'members:manage');
 const target=await c.env.DB.prepare('SELECT role FROM memberships WHERE organization_id=? AND user_id=?')
  .bind(p.organizationId,c.req.param('id')).first<{role:string}>();
 if(!target)fail('NOT_FOUND','Team member not found.',404);
 if(target.role==='owner')fail('PROTECTED_OWNER','Organization owner cannot be removed.',403);
 if(target.role==='manager'&&p.role!=='owner')fail('FORBIDDEN','Only an owner may remove managers.',403);
 await c.env.DB.batch([
  c.env.DB.prepare('DELETE FROM membership_stores WHERE organization_id=? AND user_id=?').bind(p.organizationId,c.req.param('id')),
  c.env.DB.prepare('DELETE FROM memberships WHERE organization_id=? AND user_id=?').bind(p.organizationId,c.req.param('id')),
  c.env.DB.prepare('UPDATE auth_sessions SET revoked_at=? WHERE organization_id=? AND user_id=? AND revoked_at IS NULL')
   .bind(now(),p.organizationId,c.req.param('id')),
  c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,created_at) VALUES(?,?,?,?,?,?)')
   .bind(apiId(),p.organizationId,p.userId,'team.member_removed',c.req.param('id'),now())
 ]);
 return c.json(asData({removed:true,userId:c.req.param('id')}));
});
auth.get('/audit-log',async c=>{
 const p=requirePermission(c,'members:manage');
 const limit=pageLimit(c.req.query('limit'));
 const cursor=c.req.query('cursor')??'';
 let beforeAt=0,beforeId='';
 if(cursor){
  const [t,idPart,...extra]=cursor.split(':');
  beforeAt=Number(t);beforeId=idPart??'';
  if(extra.length||!Number.isSafeInteger(beforeAt)||beforeAt<0||!z.string().uuid().safeParse(beforeId).success)
   fail('VALIDATION_ERROR','Invalid audit log cursor.',422);
 }
 const range=cursor?' AND (al.created_at<? OR (al.created_at=? AND al.id<?))':'';
 const params:unknown[]=[p.organizationId];
 if(cursor)params.push(beforeAt,beforeAt,beforeId);
 params.push(limit+1);
 const rows=await c.env.DB.prepare(`SELECT al.id,al.actor_id AS actorId,u.email AS actorEmail,
  al.action,al.target_id AS targetId,al.detail_json AS detailJson,al.created_at AS createdAt
  FROM audit_log al LEFT JOIN users u ON u.id=al.actor_id
  WHERE al.organization_id=?${range} ORDER BY al.created_at DESC,al.id DESC LIMIT ?`).bind(...params).all<{
   id:string;actorId:string|null;actorEmail:string|null;action:string;targetId:string|null;detailJson:string|null;createdAt:number
  }>();
 const items=rows.results.slice(0,limit),last=items.at(-1);
 return c.json({data:items,page:{cursor:rows.results.length>limit&&last?`${last.createdAt}:${last.id}`:null}});
});

export default auth;

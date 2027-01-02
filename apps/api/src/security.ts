import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { now, fail, type ApiContext, type ApiMiddleware, type Principal } from './types';

const utf8=new TextEncoder();
const base64=(bytes:Uint8Array):string => btoa(String.fromCharCode(...bytes));
const unbase64=(value:string):Uint8Array=> Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));
const random=(bytes=32):Uint8Array=>crypto.getRandomValues(new Uint8Array(bytes));
export const randomToken=():string=>base64(random(32)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
export async function sha256(value:string):Promise<string> {
 const digest=await crypto.subtle.digest('SHA-256',utf8.encode(value));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function passwordHash(password:string):Promise<string> {
 if(password.length<12||password.length>256) return fail('WEAK_PASSWORD','Password must be 12–256 characters.',422);
 const salt=random(16);const iters=210000; // cpu-budget-allow: development-only legacy path
 const material=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt: new Uint8Array(salt),iterations:iters},material,256);
 return 'pbkdf2$'+iters+'$'+base64(salt)+'$'+base64(new Uint8Array(bits));
}
function equalConstantTime(a:Uint8Array,b:Uint8Array):boolean{
 let mismatch=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++) mismatch |= (a[i]??0)^(b[i]??0);
 return mismatch===0;
}
export async function passwordVerify(password:string,stored:string):Promise<boolean> {
 const [algorithm,iterationsText,saltText,digestText]=stored.split('$');
 if(algorithm!=='pbkdf2'||!iterationsText||!saltText||!digestText) return false;
 const iterations=Number(iterationsText);
 if(!Number.isInteger(iterations)||iterations<100000||iterations>1000000) return false;
 const salt=unbase64(saltText), expected=unbase64(digestText);
 const material=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new Uint8Array(salt),iterations},material,expected.length*8);
 return equalConstantTime(new Uint8Array(bits),expected);
}
/**
 * Workers Free allows ~10 ms CPU per request, far below the cost of a safe server-side KDF (PBKDF2 at 210k
 * iterations is ~40 ms). The browser therefore stretches the password (PBKDF2-SHA256, 600k iterations, salted by
 * the normalised e-mail) and sends only the 256-bit derived `passwordKey`. The Worker stores a peppered HMAC of it
 * (~0.1 ms). A database leak alone does not allow offline cracking of weak passwords cheaper than the client KDF,
 * and without the pepper the stored MACs cannot be tested at all.
 * Raw `password` bodies are accepted ONLY with APP_ENV=development (local tests); never on staging/production.
 */
export const PASSWORD_KEY_PATTERN=/^[A-Za-z0-9_-]{43}$/;
export interface CredentialInput{password?:string|undefined;passwordKey?:string|undefined}
const KEY_SCHEME='hmac1';
async function credentialMac(c:ApiContext,salt:Uint8Array,passwordKey:string):Promise<Uint8Array>{
 const key=await crypto.subtle.importKey('raw',utf8.encode(pepper(c)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const material=utf8.encode('storefront:pwk:v1:'+passwordKey);
 const message=new Uint8Array(salt.length+material.length);message.set(salt,0);message.set(material,salt.length);
 return new Uint8Array(await crypto.subtle.sign('HMAC',key,message));
}
function requireKeyOutsideDevelopment(c:ApiContext,input:CredentialInput):void{
 if(input.passwordKey)return;
 if(c.env.APP_ENV!=='development'||!input.password)
  fail('PASSWORD_KEY_REQUIRED','Update the app: sign-in now sends a locally stretched password key.',422);
}
export async function hashCredential(c:ApiContext,input:CredentialInput):Promise<string>{
 requireKeyOutsideDevelopment(c,input);
 if(input.passwordKey){
  const salt=random(16);
  return KEY_SCHEME+'$'+base64(salt)+'$'+base64(await credentialMac(c,salt,input.passwordKey));
 }
 return passwordHash(input.password as string);
}
export async function verifyCredential(c:ApiContext,input:CredentialInput,stored:string):Promise<boolean>{
 requireKeyOutsideDevelopment(c,input);
 const [scheme,saltText,macText]=stored.split('$');
 if(scheme===KEY_SCHEME&&saltText&&macText&&input.passwordKey){
  return equalConstantTime(await credentialMac(c,unbase64(saltText),input.passwordKey),unbase64(macText));
 }
 // Legacy server-side PBKDF2 hashes can only be checked in disposable development databases.
 if(scheme==='pbkdf2'&&input.password&&c.env.APP_ENV==='development')return passwordVerify(input.password,stored);
 return false;
}
/** Private status token of a shop order. Derived, not stored, so an idempotent replay can return the original token
 * while the database holds only its SHA-256. Unguessable without the pepper. */
export async function shopOrderToken(c:ApiContext,shopOrderId:string):Promise<string>{
 const key=await crypto.subtle.importKey('raw',utf8.encode(pepper(c)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=await crypto.subtle.sign('HMAC',key,utf8.encode('storefront:shop-order:v1:'+shopOrderId));
 return base64(new Uint8Array(mac)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
const PIN_SCHEME='pin1';
async function pinMac(c:ApiContext,salt:Uint8Array,userId:string,organizationId:string,pin:string):Promise<Uint8Array>{
 const key=await crypto.subtle.importKey('raw',utf8.encode(pepper(c)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const material=utf8.encode(`storefront:pin:v1:${organizationId}:${userId}:${pin}`);
 const message=new Uint8Array(salt.length+material.length);message.set(salt,0);message.set(material,salt.length);
 return new Uint8Array(await crypto.subtle.sign('HMAC',key,message));
}
export async function hashPin(c:ApiContext,userId:string,organizationId:string,pin:string):Promise<string>{
 const salt=random(16);
 return `${PIN_SCHEME}$${base64(salt)}$${base64(await pinMac(c,salt,userId,organizationId,pin))}`;
}
export async function verifyPin(c:ApiContext,userId:string,organizationId:string,pin:string,stored:string|null|undefined):Promise<boolean>{
 if(!stored)return false;
 const [scheme,saltText,macText]=stored.split('$');
 if(scheme!==PIN_SCHEME||!saltText||!macText)return false;
 return equalConstantTime(await pinMac(c,unbase64(saltText),userId,organizationId,pin),unbase64(macText));
}
export function pepper(c:ApiContext):string{
 const key=c.env.SESSION_PEPPER;
 if(!key||key.length<32)return fail('SERVICE_NOT_CONFIGURED','Session encryption secret is not configured.',503);
 return key;
}
export function originAllowed(c:ApiContext):boolean {
 const origin=c.req.header('origin');
 const requestUrl=new URL(c.req.url);
 if(origin){
  if(origin===requestUrl.origin)return true;
  if(c.env.APP_ENV==='development'){
   const accepted=['http://localhost:5173','http://127.0.0.1:5173'];
   const workerLocal=['localhost','127.0.0.1'];
   if(workerLocal.includes(requestUrl.hostname) && accepted.includes(origin))return true;
  }
  return false;
 }
 // Non-browser automation must still present an explicit CSRF token on authenticated mutations.
 return true;
}
export function requireOrigin(c:ApiContext):void {
 if(!originAllowed(c))return fail('BAD_ORIGIN','Cross-origin state change blocked.',403);
}
export type SessionCreated={token:string;csrfToken:string;id:string};
export async function issueSession(c:ApiContext,userId:string,organizationId:string):Promise<SessionCreated>{
 const token=randomToken(),csrfToken=randomToken(),id=crypto.randomUUID();
 await c.env.DB.prepare('INSERT INTO auth_sessions(id,token_hash,user_id,organization_id,csrf_token,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
 .bind(id,await sha256(pepper(c)+':'+token),userId,organizationId,csrfToken,now(),now()+7*86400).run();
 return {token,csrfToken,id};
}
export function applySessionCookie(c:ApiContext,token:string):void {
 setCookie(c,'storefront_session',token,{
  httpOnly:true,secure:new URL(c.req.url).protocol==='https:',sameSite:'Lax',path:'/',maxAge:7*86400
 });
}
export function clearSessionCookie(c:ApiContext):void { deleteCookie(c,'storefront_session',{path:'/'}); }
export async function sessionContext(c:ApiContext):Promise<Principal|null>{
 const token=getCookie(c,'storefront_session');
 if(!token)return null;
 const tokenHash=await sha256(pepper(c)+':'+token);
 type Row={user_id:string;email:string;organization_id:string;role:string;id:string;csrf_token:string};
 const row=await c.env.DB.prepare(`SELECT s.id,s.user_id,s.organization_id,s.csrf_token,u.email,m.role
 FROM auth_sessions s JOIN users u ON u.id=s.user_id
 JOIN memberships m ON m.user_id=s.user_id AND m.organization_id=s.organization_id
 WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND m.status='active' LIMIT 1`)
 .bind(tokenHash,now()).first<Row>();
 if(!row||!['owner','manager','cashier','inventory'].includes(row.role))return null;
 return {sessionId:row.id,userId:row.user_id,email:row.email,organizationId:row.organization_id,role:row.role as Principal['role'],csrfToken:row.csrf_token};
}
export const authenticated:ApiMiddleware=async(c,next)=>{
 const principal=await sessionContext(c);
 if(!principal)return c.json({error:{code:'UNAUTHENTICATED',message:'Please sign in to continue.',details:[]}},401);
 const method=c.req.method;
 if(!['GET','HEAD','OPTIONS'].includes(method)){
  requireOrigin(c);
  if(c.req.header('X-CSRF-Token')!==principal.csrfToken)
   return c.json({error:{code:'CSRF_REQUIRED',message:'Invalid or missing CSRF token.',details:[]}},403);
 }
 c.set('principal',principal);
 await next();
};
export async function throttle(c:ApiContext,scope:string,identifier:string,max=10):Promise<void> {
 const key=await sha256(pepper(c)+':rate:'+scope+':'+identifier);
 const current=now(),window=900;
 const row=await c.env.DB.prepare(`INSERT INTO auth_attempts(key,attempts,window_start) VALUES(?,1,?)
 ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN auth_attempts.window_start<? THEN 1 ELSE auth_attempts.attempts+1 END,
 window_start=CASE WHEN auth_attempts.window_start<? THEN excluded.window_start ELSE auth_attempts.window_start END
 RETURNING attempts`).bind(key,current,current-window,current-window).first<{attempts:number}>();
 if(!row||row.attempts>max)return fail('RATE_LIMITED','Too many attempts; retry later.',429);
}

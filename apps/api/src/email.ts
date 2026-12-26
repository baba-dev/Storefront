import type { ApiContext } from './types';
import { apiId,fail,now } from './types';
import { randomToken,sha256,pepper } from './security';
import { connect } from 'cloudflare:sockets';
import { smtpSend,SmtpError } from './smtp';
type TokenKind='verify'|'reset';
export async function emailToken(c:ApiContext,userId:string,kind:TokenKind):Promise<string>{
 const token=randomToken(),tokenHash=await sha256(pepper(c)+':email:'+token);
 await c.env.DB.prepare('INSERT INTO email_tokens(id,user_id,token_hash,kind,created_at,expires_at) VALUES(?,?,?,?,?,?)')
  .bind(apiId(),userId,tokenHash,kind,now(),now()+(kind==='verify'?86400:1800)).run();
 return token;
}
export async function consumeToken(c:ApiContext,email:string,kind:TokenKind,token:string):Promise<string>{
 const hash=await sha256(pepper(c)+':email:'+token);
 const row=await c.env.DB.prepare(`SELECT t.id,t.user_id AS userId FROM email_tokens t JOIN users u ON u.id=t.user_id
 WHERE u.email=? AND t.token_hash=? AND t.kind=? AND t.used_at IS NULL AND t.expires_at>? LIMIT 1`)
 .bind(email,hash,kind,now()).first<{id:string;userId:string}>();
 if(!row)fail('INVALID_TOKEN','This link is invalid or expired.',422);
 const result=await c.env.DB.prepare('UPDATE email_tokens SET used_at=? WHERE id=? AND used_at IS NULL AND expires_at>?')
 .bind(now(),row!.id,now()).run();
 if(!result.meta.changes)fail('INVALID_TOKEN','This link has already been used.',409);
 return row!.userId;
}
const smtpConfigured=(e:ApiContext['env'])=>Boolean(e.SMTP_HOST&&e.SMTP_USER&&e.SMTP_PASSWORD);
/** True when a provider (SMTP relay or Resend), a sender and a secure public base URL are all set. */
export function mailConfigured(e:ApiContext['env']):boolean{
 return Boolean(e.EMAIL_FROM&&e.APP_BASE_URL?.startsWith('https://')&&(smtpConfigured(e)||e.RESEND_API_KEY));
}
/** Delivers one plain-text message through SMTP (implicit TLS) or Resend, whichever is configured. Failures surface as MAIL_UNAVAILABLE with `failure` as text. */
async function deliver(c:ApiContext,to:string,subject:string,text:string,failure:string):Promise<void>{
 if(smtpConfigured(c.env)){
  // Implicit-TLS submission (default mx.bababuilds.com:465). Workers cannot use port 25; no provider fallback after a failure.
  const port=Number(c.env.SMTP_PORT??'465');
  if(!Number.isInteger(port)||port===25)fail('MAIL_NOT_CONFIGURED','SMTP_PORT must be an implicit-TLS submission port such as 465.',503);
  try{
   await smtpSend({host:c.env.SMTP_HOST!,port,user:c.env.SMTP_USER!,password:c.env.SMTP_PASSWORD!,from:c.env.EMAIL_FROM!},{to,subject,text},
    (host,p)=>connect({hostname:host,port:p},{secureTransport:'on',allowHalfOpen:false}) as never);
  }catch(err){
   // Log only the stage and numeric reply code: never server text, recipients or credentials.
   if(err instanceof SmtpError)console.warn('smtp_failed stage='+err.stage+(err.reply?' code='+err.reply:''));
   return fail('MAIL_UNAVAILABLE',failure,503);
  }
  return;
 }
 // Plain text to avoid HTML injection; no URLs or credentials logged.
 let response:Response;
 try{
  response=await fetch('https://api.resend.com/emails',{
   method:'POST',
   headers:{Authorization:'Bearer '+c.env.RESEND_API_KEY,'Content-Type':'application/json'},
   body:JSON.stringify({
    from:c.env.EMAIL_FROM,to:[to],subject,
    text,
   }),
   signal:AbortSignal.timeout(10000),
  });
 }catch{return fail('MAIL_UNAVAILABLE',failure,503);}
 if(!response.ok)fail('MAIL_UNAVAILABLE',failure,503);
}
export async function sendEmail(c:ApiContext,to:string,subject:string,link:string):Promise<void>{
 if(!mailConfigured(c.env)||!c.env.APP_BASE_URL)
  fail('MAIL_NOT_CONFIGURED','Transactional email provider has not been configured.',503);
 const text='Storefront account security\n\nOpen the following link to continue:\n'+link+'\n\nIf you did not request this email, ignore it.\n';
 await deliver(c,to,subject,text,'Unable to send a verification email. Retry later.');
}
export function frontendLink(c:ApiContext,kind:TokenKind,token:string,email:string):string{
 const base=c.env.APP_BASE_URL;
 if(!base||!base.startsWith('https://'))fail('MAIL_NOT_CONFIGURED','A secure public application URL is required.',503);
 const pathname=kind==='verify'?'/verify-email':'/reset-password';
 const url=new URL(pathname,base);
 url.searchParams.set('token',token);url.searchParams.set('email',email);
 return url.href;
}
/** Fire-and-forget delivery: the caller's response never depends on the mail server. Failures are logged by stage only (no addresses). */
export function sendEmailInBackground(c:ApiContext,to:string,subject:string,link:string):void{
 const job=sendEmail(c,to,subject,link).catch(err=>{console.warn('mail_background_failed code='+(err&&typeof err==='object'&&'code' in err?String((err as {code:unknown}).code):'unknown'));});
 try{c.executionCtx.waitUntil(job);}catch{ /* no execution context (tests): the promise still runs to completion */ }
}
/** Header values are one line: CR/LF can never start a new header, whatever the caller passed. */
const oneLine=(v:string)=>v.replace(/[\r\n]+/g,'');
/** Fire-and-forget plain-text notice (order updates). Does nothing unless mail is configured; failure is logged by code only and never reaches the caller. */
export function sendNoticeEmailInBackground(c:ApiContext,to:string,subject:string,text:string):void{
 if(!mailConfigured(c.env))return;
 const job=deliver(c,oneLine(to),oneLine(subject),text,'Unable to send the notice.')
  .catch(err=>{console.warn('mail_background_failed code='+(err&&typeof err==='object'&&'code' in err?String((err as {code:unknown}).code):'unknown'));});
 try{c.executionCtx.waitUntil(job);}catch{ /* no execution context (tests): the promise still runs to completion */ }
}
/** Unverified accounts may sign in and sell, but must not send mail from our domain (invitations, emailed receipts). */
export async function requireVerifiedEmail(c:ApiContext,userId:string):Promise<void>{
 if(c.env.APP_ENV==='development')return;
 const row=await c.env.DB.prepare('SELECT email_verified_at AS verifiedAt FROM users WHERE id=?').bind(userId).first<{verifiedAt:number|null}>();
 if(!row?.verifiedAt)fail('EMAIL_UNVERIFIED','Verify your email address before sending email from Storefront.',403);
}

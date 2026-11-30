import type { ApiContext } from './types';
import { apiId,fail,now } from './types';
import { randomToken,sha256,pepper } from './security';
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
export async function sendEmail(c:ApiContext,to:string,subject:string,link:string):Promise<void>{
 if(!c.env.RESEND_API_KEY||!c.env.EMAIL_FROM||!c.env.APP_BASE_URL)
  fail('MAIL_NOT_CONFIGURED','Transactional email provider has not been configured.',503);
 // Plain text to avoid HTML injection; no URLs or credentials logged.
 let response:Response;
 try{
  response=await fetch('https://api.resend.com/emails',{
   method:'POST',
   headers:{Authorization:'Bearer '+c.env.RESEND_API_KEY,'Content-Type':'application/json'},
   body:JSON.stringify({
    from:c.env.EMAIL_FROM,to:[to],subject,
    text:'Storefront account security\n\nOpen the following link to continue:\n'+link+
      '\n\nIf you did not request this email, ignore it.\n',
   }),
   signal:AbortSignal.timeout(10000),
  });
 }catch{return fail('MAIL_UNAVAILABLE','Unable to send a verification email. Retry later.',503);}
 if(!response.ok)fail('MAIL_UNAVAILABLE','Unable to send a verification email. Retry later.',503);
}
export function frontendLink(c:ApiContext,kind:TokenKind,token:string,email:string):string{
 const base=c.env.APP_BASE_URL;
 if(!base||!base.startsWith('https://'))fail('MAIL_NOT_CONFIGURED','A secure public application URL is required.',503);
 const pathname=kind==='verify'?'/verify-email':'/reset-password';
 const url=new URL(pathname,base);
 url.searchParams.set('token',token);url.searchParams.set('email',email);
 return url.href;
}

import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {expect,test} from '@playwright/test';

// Runs ONLY on disposable local Wrangler state. No external email, customer or payment data.
function seedVerificationToken(userId:string,token:string,expired=false){
 const pepper=process.env.STOREFRONT_TEST_PEPPER;
 if(!pepper||pepper.length<32)throw new Error('Set STOREFRONT_TEST_PEPPER to match disposable .dev.vars');
 if(!/^[0-9a-f-]{36}$/i.test(userId))throw new Error('Invalid user ID');
 const hash=createHash('sha256').update(pepper+':email:'+token).digest('hex');
 const created=Math.floor(Date.now()/1000),expires=created+(expired?-10:3600);
 const sql=`INSERT INTO email_tokens(id,user_id,token_hash,kind,created_at,expires_at)
 VALUES('${crypto.randomUUID()}','${userId}','${hash}','verify',${created},${expires})`;
 execFileSync('pnpm',['exec','wrangler','d1','execute','storefront-dev','--local','--command',sql],{
  cwd:resolve(process.cwd(),'../api'),encoding:'utf8',timeout:60000,stdio:'pipe',
 });
}
test('verification expiry/replay, anti-enumeration and signup/login abuse limits',async({request})=>{
 const email='verify-'+crypto.randomUUID().slice(0,10)+'@storefront.test';
 const signup=async(i:number)=>request.post('/api/v1/auth/register',{
  data:{email:i===0?email:'limit-'+crypto.randomUUID().slice(0,10)+'@storefront.test',
   password:'secure-local-worker-password-2026',organizationName:'Security Fixture '+i,
   storeName:'Fixture Store',currency:i%3===0?'OMR':i%3===1?'JPY':'INR'}
 });
 const first=await signup(0);
 expect(first.status(),await first.text()).toBe(201);
 const user=(await first.json()).data as {id:string};
 seedVerificationToken(user.id,'valid-verification-token-1234567890-abcdef');
 seedVerificationToken(user.id,'expired-verification-token-1234567890-abc',true);
 const verify=(token:string)=>request.post('/api/v1/auth/verify-email',{data:{email,token}});
 expect((await verify('expired-verification-token-1234567890-abc')).status()).toBe(422);
 const confirmed=await verify('valid-verification-token-1234567890-abcdef');
 expect(confirmed.status(),await confirmed.text()).toBe(200);
 expect((await verify('valid-verification-token-1234567890-abcdef')).status()).toBe(422);
 const me=await request.get('/api/v1/auth/me');
 expect(me.status()).toBe(200);
 expect((await me.json()).data.emailVerified).toBe(true);
 for(let i=0;i<5;i++)expect((await verify('invalid-token-1234567890-long-abcdef'+i)).status()).toBe(422);
 expect((await verify('invalid-token-1234567890-long-abcdef-last')).status()).toBe(429);

 const known=await request.post('/api/v1/auth/forgot-password',{data:{email}});
 const unknown=await request.post('/api/v1/auth/forgot-password',{data:{email:'absent-'+crypto.randomUUID()+'@storefront.test'}});
 expect(known.status()).toBe(202);expect(unknown.status()).toBe(202);
 expect((await known.json()).data).toEqual((await unknown.json()).data);
 const invalidReset=await request.post('/api/v1/auth/reset-password',{
  data:{email,token:'fake-reset-link-1234567890-secure-token',newPassword:'new-password-1234567'}});
 expect(invalidReset.status()).toBe(422);

 for(let i=0;i<8;i++){
  const bad=await request.post('/api/v1/auth/login',{data:{email,password:'wrong-password-123456789'}});
  expect(bad.status()).toBe(401);
 }
 expect((await request.post('/api/v1/auth/login',{data:{email,password:'wrong-password-123456789'}})).status()).toBe(429);
 // 6 signups per 15-minute source IP are allowed; the 7th is blocked.
 for(let i=1;i<=5;i++)expect((await signup(i)).status()).toBe(201);
 expect((await signup(6)).status()).toBe(429);
});

// Order notices: who gets mail, when, and that a mail problem never touches the order. The transport is Resend's HTTPS API, faked at fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId,mail} from './fixtures/shop-app.mjs';
const MAIL={EMAIL_FROM:'Toys <shop@toys.test>',APP_BASE_URL:'https://toys.test',RESEND_API_KEY:'re_test'};
/** Runs `fn` with fetch replaced; returns the messages Resend would have sent. */
async function withMail(fn,{throws=false}={}){
 const sent=[],real=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
  if(String(url)!=='https://api.resend.com/emails')throw new Error('unexpected fetch '+url);
  if(throws)throw new Error('network down');
  sent.push(JSON.parse(init.body));return new Response('{}',{status:200});
 };
 try{await fn(sent);}finally{globalThis.fetch=real;}
 return sent;
}
const body=(over={})=>({idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity:2}],fulfilment:'pickup',paymentPreference:'cod',
 customer:{name:'Asha',phone:'9876543210',email:'asha@example.com'},...over});
const configured=()=>{const s=shop({stock:9});Object.assign(s.env,MAIL);return s;};
const idOf=s=>s.sql.prepare('SELECT id FROM shop_orders').get().id;
const confirm=(s,id,key=crypto.randomUUID())=>s.merchant(`/shop-orders/${id}/confirm-payment`,{idempotencyKey:key,method:'cash'},{'idempotency-key':key});
const move=(s,id,status)=>s.merchant(`/shop-orders/${id}/status`,{status});

test('placing an order with an email sends one notice with code, total and status link',async()=>{
 const s=configured();let r;
 const sent=await withMail(async()=>{r=await s.post(body());await s.flush();});
 assert.equal(r.status,201,JSON.stringify(r));assert.equal(sent.length,1);
 const [m]=sent;
 assert.deepEqual(m.to,['asha@example.com']);assert.match(m.subject,new RegExp(r.data.code));
 assert.match(m.text,new RegExp(r.data.code));assert.match(m.text,/Train x 2/);assert.match(m.text,/Total: INR 50\.00/);
 assert.ok(m.text.includes('https://toys.test/shop/order/'+r.data.code+'#'+r.data.statusToken),m.text);
 assert.match(m.text,/confirms your payment/);assert.doesNotMatch(m.text,/\bpaid\b|payment received/i);
});
test('no email, no notice',async()=>{
 const s=configured(),sent=await withMail(async()=>{
  const r=await s.post(body({customer:{name:'Asha',phone:'9876543210'}}));assert.equal(r.status,201);await s.flush();});
 assert.equal(sent.length,0);
});
test('mail not configured: no notice and the order is still placed',async()=>{
 const s=shop({stock:9}),sent=await withMail(async()=>{const r=await s.post(body());assert.equal(r.status,201);await s.flush();});
 assert.equal(sent.length,0);assert.equal(s.orders(),1);
});
test('a failing mail transport still gives 201',async()=>{
 const s=configured();let r;
 const sent=await withMail(async()=>{r=await s.post(body());await s.flush();},{throws:true});
 assert.equal(r.status,201);assert.equal(sent.length,0);assert.equal(s.orders(),1);
});
test('a same-key replay sends nothing more',async()=>{
 const s=configured(),b=body();
 const sent=await withMail(async()=>{
  assert.equal((await s.post(b)).status,201);await s.flush();
  assert.equal((await s.post(b)).status,200);await s.flush();});
 assert.equal(sent.length,1);
});
test('a honeypot answer sends nothing',async()=>{
 const s=configured(),sent=await withMail(async()=>{assert.equal((await s.post(body({website:'http://spam'}))).status,201);await s.flush();});
 assert.equal(sent.length,0);
});
test('confirming payment sends once, not again on a replay or a second confirmation',async()=>{
 const s=configured(),key=crypto.randomUUID();
 const sent=await withMail(async()=>{
  await s.post(body());await s.flush();const id=idOf(s);
  assert.equal((await confirm(s,id,key)).status,201);await s.flush();
  assert.equal((await confirm(s,id,key)).status,200);await s.flush();
  assert.equal((await confirm(s,id)).status,409);await s.flush();});
 assert.equal(sent.length,2);
 const m=sent[1];assert.match(m.subject,/Payment confirmed/);assert.match(m.text,/confirmed your payment/);assert.match(m.text,/#/);
});
test('shipped, ready and cancelled orders send a short notice with the status link',async()=>{
 const s=configured();
 const sent=await withMail(async()=>{
  await s.post(body({fulfilment:'delivery',address:{line1:'1 Main Rd',city:'Pune',pincode:'411001'}}));await s.flush();const id=idOf(s);
  for(const st of ['confirmed','packed','shipped'])assert.equal((await move(s,id,st)).status,200);await s.flush();
  const t=configured();await t.post(body());await t.flush();const id2=idOf(t);
  for(const st of ['confirmed','packed','ready'])assert.equal((await move(t,id2,st)).status,200);await t.flush();
  const u=configured();await u.post(body());await u.flush();
  assert.equal((await u.merchant(`/shop-orders/${idOf(u)}/cancel`,{reason:'Customer asked'})).status,200);await u.flush();
 });
 const subjects=sent.map(m=>m.subject);
 assert.equal(sent.length,6,subjects.join('|'));
 assert.ok(subjects.some(x=>/is on its way/.test(x)));assert.ok(subjects.some(x=>/ready for pickup/.test(x)));assert.ok(subjects.some(x=>/was cancelled/.test(x)));
 for(const m of sent.slice(1))if(!/received/.test(m.subject))assert.match(m.text,/https:\/\/toys\.test\/shop\/order\/SO-.*#/);
});
test('CR/LF in the recipient or subject cannot add headers',async()=>{
 const sent=await withMail(async()=>{
  const jobs=[];
  mail.sendNoticeEmailInBackground({env:{...MAIL},executionCtx:{waitUntil:p=>jobs.push(p)}},'a@b.com\r\nBcc: evil@x.com','Hi\r\nBcc: evil@x.com','line\n');
  await Promise.all(jobs);});
 assert.equal(sent.length,1);
 assert.ok(!/[\r\n]/.test(sent[0].to[0])&&!/[\r\n]/.test(sent[0].subject),JSON.stringify(sent[0]));
});

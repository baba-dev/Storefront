// The optional Turnstile check on shop orders. The Cloudflare verification endpoint is replaced by a stub on
// globalThis.fetch (the Worker bundle runs in this process), so the real service is never called; what is proven here is
// how the Worker reacts to each answer and what it sends. The live siteverify call itself is not testable offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
const order=(extra={})=>({idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity:1}],fulfilment:'pickup',paymentPreference:'cod',
 customer:{name:'Asha',phone:'9876543210'},...extra});
const SITEVERIFY='https://challenges.cloudflare.com/turnstile/v0/siteverify';
// Runs `body` with the verification endpoint answered by `answer`; every request it receives is returned.
async function withVerifier(answer,body){
 const real=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,init)=>{
  assert.equal(String(url),SITEVERIFY,'only the Turnstile endpoint may be called');
  calls.push({method:init.method,body:JSON.parse(init.body)});
  return answer();
 };
 try{await body();}finally{globalThis.fetch=real;}
 return calls;
}
const reply=success=>()=>new Response(JSON.stringify({success}),{headers:{'content-type':'application/json'}});

test('without a secret no check happens and no token is needed',async()=>{
 const s=shop({stock:3});
 const calls=await withVerifier(()=>assert.fail('must not be called'),async()=>{assert.equal((await s.post(order())).status,201);});
 assert.equal(calls.length,0);
});
test('with a secret, an order without a token is refused as BOT_CHECK_FAILED and reserves nothing',async()=>{
 const s=shop({stock:3});s.env.TURNSTILE_SECRET='unit-secret';
 const calls=await withVerifier(()=>assert.fail('no token, nothing to verify'),async()=>{
  const r=await s.post(order());
  assert.equal(r.status,403);assert.equal(r.error.code,'BOT_CHECK_FAILED');
 });
 assert.equal(calls.length,0);assert.equal(s.orders(),0);assert.equal(s.stock(),3);
});
test('with a secret, a token Cloudflare rejects is BOT_CHECK_FAILED and reserves nothing',async()=>{
 const s=shop({stock:3});s.env.TURNSTILE_SECRET='unit-secret';
 const calls=await withVerifier(reply(false),async()=>{
  const r=await s.post(order({turnstileToken:'bad-token'}));
  assert.equal(r.status,403);assert.equal(r.error.code,'BOT_CHECK_FAILED');
 });
 assert.equal(calls.length,1);assert.equal(s.orders(),0);assert.equal(s.stock(),3);
});
test('with a secret, a token Cloudflare accepts places the order and sends the secret, token and address',async()=>{
 const s=shop({stock:3});s.env.TURNSTILE_SECRET='unit-secret';
 const calls=await withVerifier(reply(true),async()=>{
  const r=await s.post(order({turnstileToken:'good-token'}),'203.0.113.9');
  assert.equal(r.status,201,JSON.stringify(r));
 });
 assert.equal(calls.length,1);assert.equal(calls[0].method,'POST');
 assert.deepEqual(calls[0].body,{secret:'unit-secret',response:'good-token',remoteip:'203.0.113.9'});
 assert.equal(s.orders(),1);assert.equal(s.stock(),2);
});
test('with a secret, an unreachable verifier is BOT_CHECK_UNAVAILABLE (503), not a silent pass',async()=>{
 const s=shop({stock:3});s.env.TURNSTILE_SECRET='unit-secret';
 await withVerifier(()=>{throw new Error('network down');},async()=>{
  const r=await s.post(order({turnstileToken:'any'}));
  assert.equal(r.status,503);assert.equal(r.error.code,'BOT_CHECK_UNAVAILABLE');
 });
 assert.equal(s.orders(),0);assert.equal(s.stock(),3);
});
test('a replay of an accepted order is answered without asking Cloudflare again',async()=>{
 const s=shop({stock:3});s.env.TURNSTILE_SECRET='unit-secret';
 const body=order({turnstileToken:'good-token'});
 const calls=await withVerifier(reply(true),async()=>{
  assert.equal((await s.post(body)).status,201);
  assert.equal((await s.post(body)).status,200);
 });
 assert.equal(calls.length,1);assert.equal(s.orders(),1);
});

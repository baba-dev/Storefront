// Status tokens are derived from SESSION_PEPPER but only their hash is stored: rotating the pepper keeps issued links
// working, while tokens derived afterwards for the same order differ. Documented in docs/deployment.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
test('pepper rotation keeps issued status links, but a replayed placement returns a different token',async()=>{
 const s=shop({stock:3}),body={idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity:1}],fulfilment:'pickup',paymentPreference:'cod',
  customer:{name:'Asha',phone:'9876543210'}};
 const placed=await s.post(body);assert.equal(placed.status,201);
 const {code,statusToken}=placed.data,status=t=>s.get('/shop/orders/'+code,{'x-order-token':t});
 assert.equal((await status(statusToken)).status,200);
 s.env.SESSION_PEPPER='rotated-pepper-0123456789abcdef012345';
 assert.equal((await status(statusToken)).status,200,'an issued link survives rotation');
 const replay=await s.post(body);assert.equal(replay.status,200);assert.equal(replay.data.code,code);
 assert.notEqual(replay.data.statusToken,statusToken);
 assert.equal((await status(replay.data.statusToken)).status,404,'a token derived with the new pepper does not match');
});

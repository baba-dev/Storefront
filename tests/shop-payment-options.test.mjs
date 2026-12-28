// UPI only works in rupees: a shop that sells in another currency must refuse a UPI order instead of accepting one
// that has no payment link. In process on the real migrations.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
const order=paymentPreference=>({idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity:1}],fulfilment:'pickup',paymentPreference,
 customer:{name:'Asha',phone:'9876543210'}});
const withUpi=currency=>{
 const s=shop({stock:5});
 s.sql.exec(`UPDATE shop_settings SET upi_id='toys@okbank',cod_enabled=1;UPDATE variants SET currency='${currency}';UPDATE organizations SET currency='${currency}'`);
 return s;
};
test('a rupee shop gets a UPI link',async()=>{
 const s=withUpi('INR'),r=await s.post(order('upi'));
 assert.equal(r.status,201,JSON.stringify(r));assert.match(r.data.upiUri,/^upi:\/\/pay\?pa=toys@okbank/);
});
test('a shop in another currency refuses a UPI order and reserves nothing',async()=>{
 const s=withUpi('USD'),r=await s.post(order('upi'));
 assert.equal(r.status,422,JSON.stringify(r));assert.equal(r.error.code,'PAYMENT_UNAVAILABLE');
 assert.equal(s.orders(),0);assert.equal(s.stock(),5);
});
test('a shop in another currency still takes cash orders',async()=>{
 const s=withUpi('USD'),r=await s.post(order('cod'));
 assert.equal(r.status,201,JSON.stringify(r));assert.equal(r.data.upiUri,null);
});

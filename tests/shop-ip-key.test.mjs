// The order throttle keys IPv6 clients on their /64, so one subscriber cannot rotate through addresses.
import test from 'node:test';
import assert from 'node:assert/strict';
import {load,shop,variantId} from './fixtures/shop-app.mjs';
const {throttleAddress}=await load('apps/api/src/client-key.ts');
const table=[
 // IPv6 -> its /64
 ['2001:db8:1:2:3:4:5:6','2001:db8:1:2::/64'],
 ['2001:db8:1:2:ffff:ffff:ffff:ffff','2001:db8:1:2::/64'],
 ['2001:DB8:1:2::1','2001:db8:1:2::/64'],
 ['2001:0db8:0001:0002:0000:0000:0000:0001','2001:db8:1:2::/64'],
 ['2001:db8::1','2001:db8:0:0::/64'],
 ['2001:db8:0:0:1::1','2001:db8:0:0::/64'],
 ['2001:db8:1:2::','2001:db8:1:2::/64'],
 ['1:2:3:4:5:6:7::','1:2:3:4::/64'],
 ['::1','0:0:0:0::/64'],
 ['::','0:0:0:0::/64'],
 ['fe80::1%eth0','fe80:0:0:0::/64'],
 ['  2001:db8:1:2::9  ','2001:db8:1:2::/64'],
 ['2001:db8:1:2:3:4:1.2.3.4','2001:db8:1:2::/64'],
 // IPv4-mapped keys as the IPv4 address
 ['::ffff:203.0.113.7','203.0.113.7'],
 ['::FFFF:203.0.113.7','203.0.113.7'],
 ['::ffff:cb00:7107','203.0.113.7'],
 ['0:0:0:0:0:ffff:203.0.113.7','203.0.113.7'],
 // left alone
 ['203.0.113.7','203.0.113.7'],
 ['unknown','unknown'],
 ['shopper','shopper'],
 ['','']
 ,
 // malformed IPv6-looking input is left alone rather than collapsed into a shared bucket
 ['2001:db8::1::2','2001:db8::1::2'],
 ['2001:db8:1:2:3:4:5:6:7','2001:db8:1:2:3:4:5:6:7'],
 ['2001:db8:1:2:3:4:5','2001:db8:1:2:3:4:5'],
 ['2001:db8:::1','2001:db8:::1'],
 ['2001:xyz::1','2001:xyz::1'],
 ['12345::1','12345::1'],
 ['::ffff:300.1.1.1','::ffff:300.1.1.1'],
 ['1:2:3:4:5:6:7:8:9::','1:2:3:4:5:6:7:8:9::'],
];
for(const [input,expected] of table)test(`throttleAddress(${JSON.stringify(input)})`,()=>assert.equal(throttleAddress(input),expected));

test('twenty addresses in one /64 share the five-order allowance and cannot drain stock',async()=>{
 const s=shop({stock:400});
 const order=n=>({idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity:1}],fulfilment:'pickup',paymentPreference:'pickup',
  customer:{name:'Asha',phone:'9876543210'},website:''});
 const statuses=[];
 for(let n=0;n<20;n++)statuses.push((await s.post(order(n),`2001:db8:aaaa:bbbb:${(n+1).toString(16)}::${n+1}`)).status);
 assert.equal(statuses.filter(x=>x===201).length,5);
 assert.equal(statuses.filter(x=>x===429).length,15);
 assert.equal(s.stock(),395);
 // A different /64 has its own allowance.
 assert.equal((await s.post(order(0),'2001:db8:aaaa:cccc::1')).status,201);
});

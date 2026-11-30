import test from 'node:test';
import assert from 'node:assert/strict';
import {publicAddress,wooOrigin,validRoute,transport} from '../apps/woo-egress/server.mjs';
test('blocks private, metadata, reserved and IPv4-mapped destinations',()=>{
 for(const ip of ['127.0.0.1','10.1.1.1','172.16.0.10','192.168.1.2','169.254.169.254',
  '100.64.0.1','0.0.0.0','198.18.0.1','203.0.113.2','::1','fc00::1','fe80::1','::ffff:127.0.0.1','2001:db8::1','2002:c0a8:0101::1','2001::1','2001:20::1','3fff::1'])
  assert.equal(publicAddress(ip),false,ip);
 assert.equal(publicAddress('8.8.8.8'),true);
 assert.equal(publicAddress('2606:4700:4700::1111'),true);
});
test('rejects unsafe host representations and redirects / arbitrary route injection',()=>{
 for(const host of ['https://127.0.0.1','https://localhost','https://192.168.1.1','http://shop.example.com',
  'https://shop.local','https://metadata.google.internal','https://shop.example.com:8443',
  'https://user:pass@shop.example.com','https://shop.example.com/path',
  'https://shop.example.com.'])assert.throws(()=>wooOrigin(host),undefined,host);
 for(const path of ['/wp-json/wc/v3/products/1/../../../admin','/wp-json/wc/v3/orders/1?redirect=http://127.0.0.1',
  '//169.254.169.254/meta','/wp-json/wc/v3/products/1?per_page=999','/wp-json/wc/v3/products?per_page=25&page=0'])
  assert.equal(validRoute(path,'GET'),false,path);
 assert.equal(validRoute('/wp-json/wc/v3/products/10/variations/3','PUT'),true);
});
test('DNS public-to-private rebinding is rejected at the socket selection boundary',async()=>{
 await assert.rejects(()=>transport({origin:'https://woo.example.org',route:'/wp-json/wc/v3/products/1',
  method:'GET',credential:{consumerKey:'key',consumerSecret:'secret'}},
 async()=>({address:'127.0.0.1',family:4})),/UNSAFE_DNS_RESULT/);
});

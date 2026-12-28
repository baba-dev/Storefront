// The richer shop: featured products, editable hero text, filters with counts and best sellers.
// In process on the real migrations, like the other shop tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop} from './fixtures/shop-app.mjs';

test('featured and hero text default to off and blank, and are public once set',async()=>{
 const s=shop();
 assert.equal((await s.get('/shop/products')).data[0].featured,false);
 assert.equal((await s.get('/shop/config')).data.heroTitle,'');
 s.sql.exec("UPDATE products SET shop_featured=1; UPDATE shop_settings SET hero_title='Play more',hero_tagline='Toys that last'");
 assert.equal((await s.get('/shop/products')).data[0].featured,true);
 const {heroTitle,heroTagline}=(await s.get('/shop/config')).data;
 assert.deepEqual([heroTitle,heroTagline],['Play more','Toys that last']);
});
test('a merchant features a product and sets the headline; other edits leave both alone',async()=>{
 const s=shop();
 assert.equal((await s.merchant('/products/p')).data.shopFeatured,false);
 assert.equal((await s.merchant('/products/p',{shopFeatured:true},{},'PATCH')).data.shopFeatured,true);
 await s.merchant('/products/p',{name:'Red Train'},{},'PATCH');
 assert.equal((await s.merchant('/products')).data[0].shopFeatured,true);
 assert.deepEqual((await s.get('/shop/products')).data.map(p=>[p.name,p.featured]),[['Red Train',true]]);
 const {updatedAt,...settings}=(await s.merchant('/shop-settings')).data;
 // The settings contract wants a UUID store id; the fixture's own store is just called 'store'.
 const storeId=crypto.randomUUID();
 s.sql.exec("INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES('org','free',5,1,500,1)");
 s.sql.prepare("INSERT INTO stores(id,organization_id,name,created_at) VALUES(?,'org','Second',2)").run(storeId);
 const saved=await s.merchant('/shop-settings',{...settings,storeId,heroTitle:'Play more',heroTagline:'Toys that last'},{},'PUT');
 assert.equal(saved.status,200,JSON.stringify(saved));
 const again=(await s.merchant('/shop-settings')).data;
 assert.deepEqual([again.heroTitle,again.heroTagline],['Play more','Toys that last']);
});

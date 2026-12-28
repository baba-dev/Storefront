// Public catalogue rules that the Worker specs do not pin: archived products, variants that cannot be sold online,
// literal search for LIKE wildcards, and an empty shop description. In process on the real migrations.
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop,variantId} from './fixtures/shop-app.mjs';
const addProduct=(s,id,name,{status='active',description=null,shopDescription=null,variant={}}={})=>{
 s.sql.prepare('INSERT INTO products(id,organization_id,name,description,status,shop_description,created_at) VALUES(?,?,?,?,?,?,1)').run(id,'org',name,description,status,shopDescription);
 const v={tracking_mode:'none',...variant};
 s.sql.prepare('INSERT INTO variants(id,organization_id,product_id,name,price_minor,currency,track_stock,tracking_mode) VALUES(?,?,?,?,?,?,0,?)')
  .run('v-'+id,'org',id,name,1000,'INR',v.tracking_mode);
};
const names=r=>r.data.map(p=>p.name).sort();

test('archived products are not listed and their detail is a 404',()=>{
 const s=shop();
 addProduct(s,'old','Old Train',{status:'archived'});
 return Promise.all([s.get('/shop/products'),s.get('/shop/products/old'),s.get('/shop/products?q=old')]).then(([list,one,search])=>{
  assert.deepEqual(names(list),['Train']);
  assert.equal(one.status,404);
  assert.deepEqual(search.data,[]);
 });
});
test('a serial-tracked variant is listed but reported as not sellable; a plain one is sellable',async()=>{
 const s=shop();
 addProduct(s,'ser','Serial Watch',{variant:{tracking_mode:'serial'}});
 const list=await s.get('/shop/products');
 const watch=list.data.find(p=>p.name==='Serial Watch'),train=list.data.find(p=>p.name==='Train');
 assert.equal(watch.variants[0].sellable,false);
 assert.equal(train.variants.find(v=>v.id===variantId).sellable,true);
});
test('% and _ in a search are matched literally, not as wildcards',async()=>{
 const s=shop();
 addProduct(s,'a','100% Cotton');addProduct(s,'b','Box_Set');addProduct(s,'c','Boxes');addProduct(s,'d','Cotton Tee');
 assert.deepEqual(names(await s.get('/shop/products?q='+encodeURIComponent('%'))),['100% Cotton']);
 assert.deepEqual(names(await s.get('/shop/products?q='+encodeURIComponent('_'))),['Box_Set']);
 assert.deepEqual(names(await s.get('/shop/products?q='+encodeURIComponent('x_S'))),['Box_Set']);
 assert.deepEqual(names(await s.get('/shop/products?q='+encodeURIComponent('100%'))),['100% Cotton']);
 assert.deepEqual(names(await s.get('/shop/products?q='+encodeURIComponent('\\'))),[]);
 assert.deepEqual(names(await s.get('/shop/products?q=box')),['Box_Set','Boxes']);
});
test('an empty shop description falls back to the product description; a real one wins',async()=>{
 const s=shop();
 addProduct(s,'e','Empty',{description:'General text',shopDescription:''});
 addProduct(s,'f','Filled',{description:'General text',shopDescription:'Shop text'});
 addProduct(s,'g','Neither');
 const list=await s.get('/shop/products');
 const by=n=>list.data.find(p=>p.name===n).description;
 assert.equal(by('Empty'),'General text');
 assert.equal(by('Filled'),'Shop text');
 assert.equal(by('Neither'),null);
});

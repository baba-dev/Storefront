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

// Filters. The fixture's own product is hidden, so it doubles as the hidden product nothing may count.
const add=(s,id,name,variants,{category='X',featured=0,stock=0}={})=>{
 s.sql.prepare('INSERT OR IGNORE INTO categories(id,organization_id,name) VALUES(?,?,?)').run(category,'org','Cat '+category);
 s.sql.prepare("INSERT INTO products(id,organization_id,category_id,name,status,shop_featured,created_at) VALUES(?,'org',?,?,'active',?,1)").run(id,category,name,featured);
 variants.forEach((v,i)=>{
  const vid=id+'-v'+i;
  s.sql.prepare("INSERT INTO variants(id,organization_id,product_id,name,price_minor,currency,track_stock,tracking_mode,measurement_mode,quantity_scale) VALUES(?,'org',?,?,?,'INR',?,?,?,?)")
   .run(vid,id,name,v.price,v.track??1,v.tracking??'none',v.measure??'unit',v.scale??1);
  if(v.stock)s.sql.prepare("INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES(?,'org','store',?,?,'receipt',1)").run('m-'+vid,vid,v.stock);
 });
};
const catalogue=()=>{
 const s=shop();s.sql.exec('UPDATE products SET shop_visible=0');
 add(s,'a','A',[{price:1000,stock:5}],{featured:1});
 add(s,'b','B',[{price:2000}]);
 add(s,'c','C',[{price:3000,stock:2}],{category:'Y'});
 add(s,'d','D',[{price:4000,track:0,tracking:'serial'}],{category:'Y'});
 return s;
};
const listed=async(s,qs)=>{const r=await s.get('/shop/products?'+qs);assert.equal(r.status,200,qs);return r.data.map(p=>p.name).join('');};
test('the price filter includes both ends',async()=>{
 assert.equal(await listed(catalogue(),'minPrice=2000&maxPrice=3000'),'BC');
});
test('in stock means something can be bought online now, so sold out and serial-tracked products are left out',async()=>{
 assert.equal(await listed(catalogue(),'inStock=1'),'AC');
});
test('in stock counts only the shop\'s own store',async()=>{
 const s=catalogue();
 s.sql.exec("INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES('org','free',5,1,500,1);INSERT INTO stores(id,organization_id,name,created_at) VALUES('other','org','Other',2);INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES('mo','org','other','b-v0',9,'receipt',1)");
 assert.equal(await listed(s,'inStock=1'),'AC');
});
test('the featured filter shows only picked products',async()=>{
 assert.equal(await listed(catalogue(),'featured=1'),'A');
});
test('unreadable prices are ignored and a reversed range is swapped',async()=>{
 const s=catalogue();
 for(const bad of ['minPrice=abc','minPrice=-5','maxPrice=1e999','minPrice=','maxPrice=10.5'])assert.equal(await listed(s,bad),'ABCD',bad);
 assert.equal(await listed(s,'minPrice=3000&maxPrice=2000'),'BC');
});
test('a product is priced by its cheapest variant, the price shown on its card',async()=>{
 const s=catalogue();add(s,'e','E',[{price:1000,stock:1},{price:5000,stock:1}]);
 assert.equal(await listed(s,'minPrice=4500'),'');
 assert.equal(await listed(s,'maxPrice=1000'),'AE');
});
test('paging through a filtered list neither repeats nor skips',async()=>{
 const s=catalogue();
 const one=await s.get('/shop/products?inStock=1&limit=1'),two=await s.get('/shop/products?inStock=1&limit=1&cursor='+one.page.cursor);
 assert.deepEqual([one.data[0].name,two.data[0].name,two.page.cursor],['A','C',null]);
});
const facets=async(s,qs='')=>{const r=await s.get('/shop/facets?'+qs);assert.equal(r.status,200,JSON.stringify(r));return r.data;};
const counts=f=>Object.fromEntries(f.categories.map(c=>[c.id,c.count]));
test('counts with no filters describe the whole visible catalogue',async()=>{
 const f=await facets(catalogue());
 assert.deepEqual({...f,categories:counts(f)},{total:4,priceMinMinor:1000,priceMaxMinor:4000,inStock:2,featured:1,categories:{X:2,Y:2}});
});
test('each count keeps the other filters and drops its own',async()=>{
 const f=await facets(catalogue(),'category=X&inStock=1');
 assert.deepEqual([f.total,counts(f),f.inStock],[1,{X:1,Y:1},1]);
 const g=await facets(catalogue(),'minPrice=3000');
 assert.deepEqual([g.total,g.priceMinMinor,g.priceMaxMinor,counts(g)],[2,1000,4000,{X:0,Y:2}]);
});
test('counts for a search nothing matches are zero, not empty',async()=>{
 const f=await facets(catalogue(),'q=zzz');
 assert.deepEqual([f.total,f.priceMinMinor,f.priceMaxMinor,f.inStock,f.featured],[0,0,0,0,0]);
});

// Best sellers. Orders are written directly: how a sale is rung up is not under test here.
const DAY=86400,today=()=>Math.floor(Date.now()/1000);
const sell=(s,variantId,quantity,{status='completed',at=today()-DAY,refund=0}={})=>{
 const n=crypto.randomUUID();
 s.sql.prepare("INSERT OR IGNORE INTO users(id,email,created_at) VALUES('till','till@toys.test',1)").run();
 s.sql.prepare("INSERT INTO orders(id,organization_id,store_id,cashier_id,status,currency,subtotal_minor,total_minor,created_at) VALUES(?,'org','store','till',?,'INR',0,0,?)").run('o'+n,status,at);
 s.sql.prepare("INSERT INTO order_items(id,order_id,variant_id,name_snapshot,quantity,unit_price_minor,total_minor) VALUES(?,?,?,'x',?,0,0)").run('i'+n,'o'+n,variantId,quantity);
 if(refund){
  s.sql.prepare("INSERT INTO refunds(id,organization_id,order_id,actor_id,amount_minor,reason,method,created_at) VALUES(?,'org',?,'till',0,'x','external_card',?)").run('r'+n,'o'+n,at);
  s.sql.prepare("INSERT INTO refund_items(id,refund_id,order_item_id,quantity,amount_minor) VALUES(?,?,?,?,0)").run('ri'+n,'r'+n,'i'+n,refund);
 }
};
const best=async s=>{const r=await s.get('/shop/best-sellers');assert.equal(r.status,200,JSON.stringify(r));return r.data.map(p=>p.name).join('');};
test('best sellers are ranked by units sold, across all of a product\'s variants',async()=>{
 const s=catalogue();add(s,'e','E',[{price:1000,stock:1},{price:2000,stock:1}]);
 sell(s,'a-v0',5);sell(s,'b-v0',9);sell(s,'e-v0',6);sell(s,'e-v1',4);
 assert.equal(await best(s),'EBA');
});
test('returned units do not count, and a fully returned product drops out',async()=>{
 const s=catalogue();
 sell(s,'a-v0',5);sell(s,'b-v0',9,{status:'partially_returned',refund:6});sell(s,'c-v0',4,{status:'returned',refund:4});
 assert.equal(await best(s),'AB');
});
test('only finished sales from the last 90 days count',async()=>{
 const s=catalogue();
 sell(s,'a-v0',1);sell(s,'b-v0',9,{at:today()-91*DAY});sell(s,'c-v0',9,{status:'voided'});
 assert.equal(await best(s),'A');
});
test('weighed products do not count: 500 grams is not 500 sales',async()=>{
 const s=catalogue();add(s,'w','W',[{price:100,measure:'weighted',scale:1000}]);
 sell(s,'w-v0',500);sell(s,'a-v0',1);
 assert.equal(await best(s),'A');
});
test('another organization\'s sales never reach this shop',async()=>{
 const s=catalogue();
 s.sql.exec("INSERT INTO organizations(id,name,currency,created_at) VALUES('org2','Other','INR',2)");
 sell(s,'a-v0',1);s.sql.exec("UPDATE orders SET organization_id='org2'");
 assert.equal(await best(s),'');
});
test('no sales means an empty list, and no sales figure is ever published',async()=>{
 const s=catalogue();
 assert.equal(await best(s),'');
 sell(s,'a-v0',7);
 const text=JSON.stringify((await s.get('/shop/best-sellers')).data);
 assert.doesNotMatch(text,/units|quantity|sold/i);
});
test('at most eight best sellers are listed',async()=>{
 const s=catalogue();
 for(let i=0;i<10;i++){add(s,'z'+i,'Z',[{price:100}]);sell(s,`z${i}-v0`,1);}
 assert.equal((await s.get('/shop/best-sellers')).data.length,8);
});
test('the ranking is remembered, but a product hidden since then disappears at once',async t=>{
 const s=catalogue(),kept=new Map();
 t.after(()=>{delete globalThis.caches;});
 globalThis.caches={default:{match:async k=>kept.get(String(k))?.clone(),put:async(k,r)=>{kept.set(String(k),r);}}};
 sell(s,'a-v0',5);sell(s,'b-v0',9);
 assert.equal(await best(s),'BA');await s.flush();
 assert.equal(kept.size,1);
 sell(s,'a-v0',50);
 assert.equal(await best(s),'BA','the ranking comes from the cache');
 s.sql.exec("UPDATE products SET shop_visible=0 WHERE id='b'");
 assert.equal(await best(s),'A');
});
test('products kept out of the shop never crowd the best sellers out, however well they sell in store',async()=>{
 const s=catalogue();
 sell(s,'a-v0',1);
 for(let i=0;i<30;i++){add(s,'h'+i,'H',[{price:100}]);sell(s,`h${i}-v0`,50);}
 s.sql.exec("UPDATE products SET shop_visible=0 WHERE name='H'");
 assert.equal(await best(s),'A');
});
// Without an index on the product, each price and stock lookup reads every variant in the shop: 500 products meant two million rows per filter change.
test('the list, the counts and the price sort look up variants by product, not by reading them all',async()=>{
 for(const path of ['/shop/facets?inStock=1','/shop/products?inStock=1&minPrice=1','/shop/products?sort=price_asc']){
  const s=catalogue(),seen=[],prepare=s.sql.prepare.bind(s.sql);
  s.sql.prepare=text=>{seen.push(text);return prepare(text);};
  assert.equal((await s.get(path)).status,200);
  const plans=seen.filter(t=>/FROM products p/.test(t)&&/FROM variants v/.test(t)).map(t=>prepare('EXPLAIN QUERY PLAN '+t).all(...Array(t.split('?').length-1).fill(0)).map(r=>r.detail));
  assert.ok(plans.length,path);
  for(const plan of plans){
   const variants=plan.filter(d=>/^(SEARCH|SCAN) v\b/.test(d));
   assert.ok(variants.length,path);
   for(const d of variants)assert.match(d,/product_id=\?/,path+': '+d);
  }
 }
});

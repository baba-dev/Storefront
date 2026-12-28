// The shop belongs to exactly one organization per deployment: SHOP_ORGANIZATION_ID, else the oldest organization.
// Development skips the binding (the shared-database worker specs register a fresh organization each).
import test from 'node:test';
import assert from 'node:assert/strict';
import {shop} from './fixtures/shop-app.mjs';
const settings={enabled:true,storeId:'',deliveryFeeMinor:0,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,upiId:'evil@bank',upiPayee:'Evil',
 contactText:'',policyText:'',lowStockThreshold:3};
// A second organization, registered later than the merchant's, with its own store and an enabled shop row of its own.
function stranger(s,{enabled=false}={}){
 s.sql.exec(`INSERT INTO organizations(id,name,currency,created_at) VALUES('evil','Evil Shop','INR',99);
  INSERT INTO stores(id,organization_id,name,created_at) VALUES('${THEIRS}','evil','Main',99);`);
 if(enabled){
  s.sql.exec("UPDATE shop_settings SET enabled=0 WHERE organization_id='org'");
  s.sql.exec(`INSERT INTO shop_settings(organization_id,enabled,store_id,upi_id,updated_at) VALUES('evil',1,'${THEIRS}','evil@bank',99)`);
 }
 return {...settings,storeId:THEIRS};
}
const MINE='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',THEIRS='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',TIE='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const prod=s=>{s.env.APP_ENV='production';s.sql.exec("INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES('org','free',5,1,500,1)");s.sql.prepare("INSERT INTO stores(id,organization_id,name,created_at) VALUES(?,'org','Second',2)").run(MINE);return s;};

test('a later organization cannot enable the shop (403) and writes nothing',async()=>{
 const s=prod(shop()),input=stranger(s),put=s.as('evil','PUT');
 const r=await put('/shop-settings',input);
 assert.equal(r.status,403);assert.equal(r.error.code,'SHOP_NOT_AVAILABLE');
 assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM shop_settings WHERE organization_id='evil'").get().n,0);
 // Saving a closed shop is refused too: a stranger may not create shop state at all.
 assert.equal((await put('/shop-settings',{...input,enabled:false})).status,403);
 // Reading its own defaults is fine.
 assert.equal((await s.as('evil')('/shop-settings')).status,200);
});
test("a later organization's enabled row is never served",async()=>{
 const s=prod(shop());stranger(s,{enabled:true});
 for(const path of ['/shop/config','/shop/products','/shop/categories']){
  const r=await s.get(path);
  assert.equal(r.status,404,path);assert.equal(r.error.code,'SHOP_DISABLED');
 }
});
test('the oldest organization can enable and is served',async()=>{
 const s=prod(shop());stranger(s);
 s.sql.exec("UPDATE shop_settings SET enabled=0 WHERE organization_id='org'");
 assert.equal((await s.get('/shop/config')).status,404);
 const r=await s.merchant('/shop-settings',{...settings,storeId:MINE,upiId:null},{},'PUT');
 assert.equal(r.status,200);
 const cfg=await s.get('/shop/config');
 assert.equal(cfg.status,200);assert.equal(cfg.data.name,'Toys');
});
test('ties on created_at go to the smaller id',async()=>{
 const s=prod(shop());
 s.sql.exec(`INSERT INTO organizations(id,name,currency,created_at) VALUES('aaa','Tie','INR',1);INSERT INTO stores(id,organization_id,name,created_at) VALUES('${TIE}','aaa','Main',1)`);
 s.sql.exec(`INSERT INTO shop_settings(organization_id,enabled,store_id,updated_at) VALUES('aaa',0,'${TIE}',1);UPDATE shop_settings SET enabled=0 WHERE organization_id='org'`);
 assert.equal((await s.as('org','PUT')('/shop-settings',{...settings,storeId:MINE})).status,403);
 assert.equal((await s.as('aaa','PUT')('/shop-settings',{...settings,storeId:TIE,upiId:null})).status,200);
});
test('SHOP_ORGANIZATION_ID overrides the oldest rule',async()=>{
 const s=prod(shop());stranger(s,{enabled:true});
 s.env.SHOP_ORGANIZATION_ID='evil';
 assert.equal((await s.get('/shop/config')).data.name,'Evil Shop');
 const merchant=await s.merchant('/shop-settings',{...settings,storeId:MINE},{},'PUT');
 assert.equal(merchant.status,403);
 // A set variable naming an organization that does not exist serves nothing.
 s.env.SHOP_ORGANIZATION_ID='missing';
 assert.equal((await s.get('/shop/config')).status,404);
});
test('development does not enforce the binding',async()=>{
 const s=shop();const input=stranger(s);
 s.sql.exec("UPDATE shop_settings SET enabled=0 WHERE organization_id='org'");
 assert.equal((await s.as('evil','PUT')('/shop-settings',input)).status,200);
 assert.equal((await s.get('/shop/config')).data.name,'Evil Shop');
});

const enabledRows=s=>s.sql.prepare('SELECT organization_id AS o FROM shop_settings WHERE enabled=1 ORDER BY 1').all().map(r=>r.o);
test('rebinding while another organization\'s row is still enabled: the bound merchant can enable and the stray row is closed',async()=>{
 const s=prod(shop());stranger(s,{enabled:true});
 s.env.SHOP_ORGANIZATION_ID='org';
 assert.equal((await s.get('/shop/config')).status,404);
 const r=await s.merchant('/shop-settings',{...settings,storeId:MINE,upiId:null},{},'PUT');
 assert.equal(r.status,200,JSON.stringify(r));
 assert.deepEqual(enabledRows(s),['org']);
 const cfg=await s.get('/shop/config');
 assert.equal(cfg.status,200);assert.equal(cfg.data.name,'Toys');
});
test('saving a closed shop as the bound organization leaves other rows alone',async()=>{
 const s=prod(shop());stranger(s,{enabled:true});
 s.env.SHOP_ORGANIZATION_ID='org';
 assert.equal((await s.merchant('/shop-settings',{...settings,enabled:false,storeId:MINE,upiId:null},{},'PUT')).status,200);
 assert.deepEqual(enabledRows(s),['evil']);
});
test('a non-bound organization still gets 403 and nobody\'s row is touched',async()=>{
 const s=prod(shop());stranger(s,{enabled:true});
 s.env.SHOP_ORGANIZATION_ID='org';
 assert.equal((await s.as('evil','PUT')('/shop-settings',{...settings,enabled:false,storeId:THEIRS})).status,403);
 assert.deepEqual(enabledRows(s),['evil']);
});
test('development keeps the single-enabled 409 and closes nobody',async()=>{
 const s=shop();const input=stranger(s);
 s.sql.exec(`INSERT INTO plan_entitlements(organization_id,plan,max_stores,max_registers,max_products,created_at) VALUES('org','free',5,1,500,1)`);
 const r=await s.as('evil','PUT')('/shop-settings',input);
 assert.equal(r.status,409);assert.equal(r.error.code,'SHOP_ALREADY_ENABLED');
 assert.deepEqual(enabledRows(s),['org']);
});

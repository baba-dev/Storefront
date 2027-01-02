// The real Hono app in process on the real migrations (node:sqlite), with hooks to run something at an exact point
// inside a request. Shared by the shop race tests.
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../..',import.meta.url)),migrations=root+'apps/api/migrations/';
// esbuild ships with wrangler; it is not a direct dependency of this repository.
const {build}=createRequire(createRequire(root+'apps/api/package.json').resolve('wrangler'))('esbuild');
export const load=async entry=>{
 const bundle=await build({entryPoints:[root+entry],bundle:true,write:false,format:'esm',platform:'neutral',
 mainFields:['module','main'],conditions:['workerd','worker','import'],external:['cloudflare:*','node:*'],
 // Raw sockets exist only in workerd and are never opened here.
 plugins:[{name:'sockets',setup(b){b.onResolve({filter:/^cloudflare:sockets$/},a=>({path:a.path,namespace:'stub'}));
  b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const connect=()=>{throw new Error("no sockets")}'}));}}]});
 return import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
};
const app=(await load('apps/api/src/index.ts')).default;
/** The mail module on its own, for tests that need to call it with hostile input. */
export const mail=await load('apps/api/src/email.ts');
export const variantId=crypto.randomUUID();
export function shop({stock=1}={}){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort())sql.exec(readFileSync(migrations+file,'utf8'));
 sql.exec(`INSERT INTO organizations(id,name,currency,created_at) VALUES('org','Toys','INR',1);
  INSERT INTO stores(id,organization_id,name,created_at) VALUES('store','org','Main',1);
  INSERT INTO products(id,organization_id,name,status,created_at) VALUES('p','org','Train','active',1);
  INSERT INTO variants(id,organization_id,product_id,name,price_minor,currency,track_stock) VALUES('${variantId}','org','p','Train',2500,'INR',1);
  INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,created_at) VALUES('m','org','store','${variantId}',${stock},'receipt',1);
  INSERT INTO shop_settings(organization_id,enabled,store_id,updated_at) VALUES('org',1,'store',1);`);
 // Hooks run once each, in order, just before the next statement that matches.
 const hooks=[];
 const reach=async text=>{if(hooks[0]?.at.test(text))await hooks.shift().run();};
 const statement=(text,args=[])=>({text,args,bind:(...a)=>statement(text,a),
  async first(){await reach(text);return sql.prepare(text).get(...args)??null;},
  async all(){await reach(text);return {results:sql.prepare(text).all(...args)};},
  async run(){await reach(text);sql.prepare(text).run(...args);return {};}});
 const DB={prepare:text=>statement(text),async batch(list){
  await reach('BATCH');sql.exec('BEGIN');
  try{const out=list.map(s=>({meta:{changes:Number(sql.prepare(s.text).run(...s.args).changes)}}));sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}
 }};
 const jobs=[],env={DB,APP_ENV:'development',SESSION_PEPPER:'unit-test-pepper-0123456789abcdef0123'};
 const post=async(body,ip='shopper')=>{
  const r=await app.fetch(new Request('http://shop.test/api/v1/shop/orders',{method:'POST',body:JSON.stringify(body),
   headers:{'content-type':'application/json','cf-connecting-ip':ip}}),env,{waitUntil:p=>jobs.push(p),passThroughOnException(){}});
  return {status:r.status,...await r.json()};
 };
 // A public (signed-out) read of the shop API, e.g. '/shop/products?q=x'.
 const get=async(path,headers={})=>{
  const r=await app.fetch(new Request('http://shop.test/api/v1'+path,{headers:{'cf-connecting-ip':'shopper',...headers}}),env,{waitUntil:p=>jobs.push(p),passThroughOnException(){}});
  return {status:r.status,...await r.json()};
 };
 // A signed-in merchant request; the session row is written directly because signing in is not under test.
 // `as(org)` signs in as the owner of another organization already present in the database.
 let sessions=0;
 const as=(org,method,first=false)=>{
  const n=++sessions,sfx=first?'':'-'+n,token='unit-session'+sfx,csrf='unit-csrf'+sfx,user='owner'+sfx;
  sql.prepare('INSERT INTO users(id,email,created_at) VALUES(?,?,1)').run(user,(first?'owner':user)+'@toys.test');
  sql.prepare("INSERT INTO memberships(organization_id,user_id,role) VALUES(?,?,'owner')").run(org,user);
  sql.prepare('INSERT INTO auth_sessions(id,token_hash,user_id,organization_id,csrf_token,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
   .run('session'+sfx,createHash('sha256').update(env.SESSION_PEPPER+':'+token).digest('hex'),user,org,csrf,1,4102444800);
  return async(path,body,headers={},verb)=>{
   const r=await app.fetch(new Request('http://shop.test/api/v1'+path,{method:verb??method??(body?'POST':'GET'),body:body&&JSON.stringify(body),
    headers:{'content-type':'application/json',cookie:'storefront_session='+token,'x-csrf-token':csrf,...headers}}),env,{waitUntil:p=>jobs.push(p),passThroughOnException(){}});
   return {status:r.status,...await r.json()};
  };
 };
 const merchant=as('org',undefined,true);
 return {sql,env,post,get,merchant,as,flush:async()=>{await Promise.all(jobs.splice(0));},before:(at,run)=>hooks.push({at,run}),pending:()=>hooks.length,
  stock:()=>sql.prepare('SELECT quantity FROM stock_balances').get().quantity,orders:()=>sql.prepare('SELECT COUNT(*) AS n FROM shop_orders').get().n};
}

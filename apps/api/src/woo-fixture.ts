import type {Bindings} from './types';
import {integerId} from './woo-model';
const id=()=>crypto.randomUUID();
const data=(x:unknown,status=200,extra:Record<string,string>={})=>
 new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json',...extra}});
export function fixtureAllowed(env:Bindings):boolean{
 return env.APP_ENV==='development'&&env.WOO_EGRESS_TEST_MODE==='true'&&
  env.WOO_EGRESS_GATEWAY_URL==='http://127.0.0.1:8788/woo';
}
type Request={origin:string;route:string;method:string;payload:unknown};
export async function fixtureRemote(env:Bindings,req:Request):Promise<Response>{
 if(!fixtureAllowed(env)||req.origin!=='https://shop.example.com')
  return data({error:'fixture disabled'},503);
 const url=new URL(req.route,'https://shop.example.com');
 const parts=url.pathname.split('/').filter(Boolean);
 if(parts[0]!=='wp-json'||parts[1]!=='wc'||parts[2]!=='v3')
  return data({error:'invalid API route'},404);
 const entity=parts[3],remoteId=Number(parts[4]),child=parts[5],childId=Number(parts[6]);
 const failKind=req.method==='PUT'?'put':'get';
 const fail=await env.DB.prepare('SELECT remaining FROM woo_fixture_failures WHERE kind=?')
 .bind(failKind).first<{remaining:number}>();
 if((fail?.remaining??0)>0){
  await env.DB.prepare('UPDATE woo_fixture_failures SET remaining=remaining-1 WHERE kind=?')
  .bind(failKind).run();
  return data({message:'simulated provider outage'},503);
 }
 await env.DB.prepare('INSERT INTO woo_fixture_calls(id,method,route,created_at) VALUES(?,?,?,?)')
 .bind(id(),req.method,req.route,Math.floor(Date.now()/1000)).run();
 if(entity==='products'){
  const product={id:301,type:'variable',name:'Cotton shirt',status:'publish',
   manage_stock:false,variations:[401,402]};
  if(parts.length===4)return data([product],200,{'x-wp-totalpages':'1'});
  if(remoteId!==301)return data({message:'not found'},404);
  if(child==='variations'){
   if(parts.length===6){
    const all=await env.DB.prepare('SELECT * FROM woo_fixture_variations ORDER BY id').all();
    return data(all.results.map(v=>({id:v.id,sku:v.sku,price:v.price,status:'publish',
     manage_stock:Boolean(v.manage_stock),stock_quantity:v.stock_quantity,attributes:JSON.parse(String(v.attributes_json))})),
     200,{'x-wp-totalpages':'1'});
   }
   const v=await env.DB.prepare('SELECT * FROM woo_fixture_variations WHERE id=?')
   .bind(childId).first();
   if(!v)return data({message:'not found'},404);
   if(req.method==='PUT'){
    const body=req.payload as {stock_quantity?:unknown};
    if(!Number.isSafeInteger(body?.stock_quantity)||Number(body.stock_quantity)<0)
     return data({message:'invalid quantity'},422);
    await env.DB.prepare('UPDATE woo_fixture_variations SET stock_quantity=? WHERE id=?')
    .bind(body.stock_quantity,childId).run();
    v.stock_quantity=body.stock_quantity;
   }
   return data({id:v.id,sku:v.sku,price:v.price,status:'publish',
    manage_stock:Boolean(v.manage_stock),stock_quantity:v.stock_quantity,attributes:JSON.parse(String(v.attributes_json))});
  }
  return data(product);
 }
 if(entity==='orders'){
  if(parts.length===4){
   const all=await env.DB.prepare('SELECT json FROM woo_fixture_orders ORDER BY id').all<{json:string}>();
   return data(all.results.map(x=>JSON.parse(x.json)),200,{'x-wp-totalpages':'1'});
  }
  const row=await env.DB.prepare('SELECT json FROM woo_fixture_orders WHERE id=?')
  .bind(remoteId).first<{json:string}>();
  if(!row)return data({message:'not found'},404);
  const order=JSON.parse(row.json) as {refund_details?:unknown};
  if(child==='refunds')return data(order.refund_details??[]);
  return data(order);
 }
 return data({message:'invalid API route'},404);
}
export async function fixtureManage(env:Bindings,command:string,payload:unknown):Promise<unknown>{
 if(!fixtureAllowed(env))throw Error('WOO_FIXTURE_DISABLED');
 if(command==='reset'){
  await env.DB.batch([
   env.DB.prepare('DELETE FROM woo_fixture_orders'),
   env.DB.prepare('DELETE FROM woo_fixture_calls'),
   env.DB.prepare('UPDATE woo_fixture_failures SET remaining=0'),
   env.DB.prepare("UPDATE woo_fixture_variations SET stock_quantity=5,manage_stock=1,price=CASE id WHEN 401 THEN '118.00' ELSE '125.00' END,sku=CASE id WHEN 401 THEN 'COTTON-BLUE' ELSE 'COTTON-RED' END")
  ]);
  return {ok:true};
 }
 if(command==='order'){
  const order=payload as {id?:unknown};
  if(!integerId(order?.id))throw Error('INVALID_FIXTURE_ORDER');
  await env.DB.prepare('INSERT INTO woo_fixture_orders(id,json) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json')
  .bind(order.id,JSON.stringify(order)).run();
  return {ok:true};
 }
 if(command==='variation'){
  const v=payload as {id?:unknown;price?:string;sku?:string;manage_stock?:boolean};
  if(!integerId(v?.id)||typeof v.price!=='string'||typeof v.sku!=='string')throw Error('INVALID_FIXTURE_VARIATION');
  await env.DB.prepare('UPDATE woo_fixture_variations SET price=?,sku=?,manage_stock=COALESCE(?,manage_stock) WHERE id=?')
  .bind(v.price,v.sku,typeof v.manage_stock==='boolean'?Number(v.manage_stock):null,v.id).run();
  return {ok:true};
 }
 if(command==='fail'){
  const req=payload as {put?:number;get?:number};
  if(!Number.isInteger(req.put??0)||!Number.isInteger(req.get??0))throw Error('INVALID_FIXTURE_FAILURE');
  await env.DB.batch([
   env.DB.prepare("UPDATE woo_fixture_failures SET remaining=? WHERE kind='put'").bind(Math.max(0,Math.min(8,req.put??0))),
   env.DB.prepare("UPDATE woo_fixture_failures SET remaining=? WHERE kind='get'").bind(Math.max(0,Math.min(8,req.get??0)))
  ]);
  return {ok:true};
 }
 if(command==='state'){
  const rows=await env.DB.prepare('SELECT id,stock_quantity FROM woo_fixture_variations').all<{id:number;stock_quantity:number}>();
  const calls=await env.DB.prepare('SELECT method,route FROM woo_fixture_calls ORDER BY created_at LIMIT 200').all();
  return {stocks:Object.fromEntries(rows.results.map(x=>[x.id,x.stock_quantity])),requests:calls.results};
 }
 throw Error('UNKNOWN_FIXTURE_COMMAND');
}

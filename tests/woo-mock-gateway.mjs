/**
 * Test-only signed gateway simulator for real Worker+D1 integration.
 * No private endpoint bypass in production. Binds to localhost only.
 */
import http from 'node:http';
import crypto from 'node:crypto';
const secret=process.env.WOO_EGRESS_GATEWAY_SECRET||'ci-only-woo-egress-secret-32bytes-test';
const products=[{id:301,type:'variable',name:'Cotton shirt',status:'publish',manage_stock:false,
 variations:[401,402]}];
const variations=new Map([
 [401,{id:401,sku:'COTTON-BLUE',price:'118.00',status:'publish',manage_stock:true,
  stock_quantity:5,attributes:[{name:'Color',option:'Blue'}]}],
 [402,{id:402,sku:'COTTON-RED',price:'125.00',status:'publish',manage_stock:true,
  stock_quantity:5,attributes:[{name:'Color',option:'Red'}]}]
]);
const orders=new Map();
let requests=[],failPut=0,failGet=0;
const send=(r,status,obj)=>{r.writeHead(status,{'content-type':'application/json'});r.end(JSON.stringify(obj));};
const signed=(headers,raw)=>{
 const ts=String(headers['x-sf-timestamp']||''),sig=String(headers['x-sf-signature']||'');
 const expected=crypto.createHmac('sha256',secret).update(ts+'.'+raw).digest('base64');
 return Math.abs(Number(ts)-Date.now()/1000)<60&&sig.length===expected.length&&
 crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected));
};
http.createServer((req,res)=>{
 let body='';
 req.on('data',chunk=>{body+=chunk;if(body.length>500_000)req.destroy();});
 req.on('end',()=>{
  try{
   if(req.url==='/__control/reset'){
    orders.clear();requests=[];failPut=0;failGet=0;
    variations.get(401).stock_quantity=5;variations.get(402).stock_quantity=5;
    return send(res,200,{ok:true});
   }
   if(req.url==='/__control/variation'){
    const data=JSON.parse(body),old=variations.get(data.id);
    if(!old)return send(res,404,{error:'UNKNOWN_VARIATION'});
    variations.set(data.id,{...old,...data});return send(res,200,{ok:true});
   }
   if(req.url==='/__control/order'){
    const order=JSON.parse(body);orders.set(order.id,order);return send(res,200,{ok:true});
   }
   if(req.url==='/__control/fail'){
    const value=JSON.parse(body);failPut=value.put||0;failGet=value.get||0;return send(res,200,{ok:true});
   }
   if(req.url==='/__control/state')return send(res,200,{
    requests,stocks:Object.fromEntries([...variations].map(([id,v])=>[id,v.stock_quantity]))
   });
   if(req.url!=='/woo'||!signed(req.headers,body))return send(res,401,{error:'UNAUTHORIZED'});
   const input=JSON.parse(body);
   if(input.origin!=='https://shop.example.com'||!input.route.startsWith('/wp-json/wc/v3/')||
    !['GET','PUT'].includes(input.method))return send(res,403,{error:'UNSAFE_ROUTE'});
   requests.push({method:input.method,route:input.route});
   if(input.method==='PUT'&&failPut-->0)return send(res,200,{status:503,body:'{"message":"outage"}'});
   if(input.method==='GET'&&failGet-->0)return send(res,200,{status:503,body:'{"message":"outage"}'});
   const url=new URL(input.route,'https://shop.example.com'),segments=url.pathname.split('/').filter(Boolean);
   const [_,__,v3,entity,id,sub,variation]=segments;
   if(entity==='products'){
    if(!id)return send(res,200,{status:200,body:JSON.stringify(products),
      headers:{'x-wp-totalpages':'1','content-type':'application/json'}});
    if(Number(id)!==301)return send(res,200,{status:404,body:'{}'});
    if(sub==='variations'){
     if(variation){
      const v=variations.get(Number(variation));
      if(!v)return send(res,200,{status:404,body:'{}'});
      if(input.method==='PUT')v.stock_quantity=input.payload.stock_quantity;
      return send(res,200,{status:200,body:JSON.stringify(v)});
     }
     return send(res,200,{status:200,body:JSON.stringify([...variations.values()])});
    }
    return send(res,200,{status:200,body:JSON.stringify(products[0])});
   }
   if(entity==='orders'){
    if(!id)return send(res,200,{status:200,body:JSON.stringify([...orders.values()]),
     headers:{'x-wp-totalpages':'1'}});
    const order=orders.get(Number(id));
    if(!order)return send(res,200,{status:404,body:'{}'});
    if(sub==='refunds')return send(res,200,{status:200,
     body:JSON.stringify(order.refund_details||[])});
    return send(res,200,{status:200,body:JSON.stringify(order)});
   }
   return send(res,200,{status:404,body:'{}'});
  }catch{return send(res,500,{error:'MOCK_FAILURE'});}
 });
}).listen(8788,'127.0.0.1');

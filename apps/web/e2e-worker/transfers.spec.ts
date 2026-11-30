import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {expect,test} from '@playwright/test';
import {createStockedVariant,get,post,registerMerchant} from './support';

function addTestWarehouseEntitlement(organizationId:string):void {
 // TEST-ONLY local D1 fixture. Never calls a remote database or a payment/billing endpoint.
 if(!/^[0-9a-f-]{36}$/i.test(organizationId))throw new Error('Invalid fixture organization identifier');
 const apiDir=resolve(process.cwd(),'../api');
 const sql="UPDATE plan_entitlements SET max_stores=3 WHERE organization_id='"+organizationId+"'";
 execFileSync('pnpm',['exec','wrangler','d1','execute','storefront-dev','--local','--command',sql],{
  cwd:apiDir,encoding:'utf8',timeout:60000,stdio:'pipe',
 });
}

test('simultaneous stock sends and repeated receive cannot create/destroy inventory',async({request})=>{
 const m=await registerMerchant(request,'Transfer Integrity');
 addTestWarehouseEntitlement(m.organizationId);
 const warehouse=await post<{data:{id:string}}>(request,'/stores',
  {name:'Second Warehouse',timezone:'Asia/Kolkata'},m,201);
 const variant=await createStockedVariant(request,m,1);
 const payload=(key:string)=>({
  idempotencyKey:key,fromStoreId:m.storeId,toStoreId:warehouse.data.id,variantId:variant,quantity:1,
 });
 const keyA=crypto.randomUUID(),keyB=crypto.randomUUID();
 const send=(body:ReturnType<typeof payload>)=>request.post('/api/v1/inventory/transfers',{
  data:body,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':body.idempotencyKey},
 });
 const [a,b]=await Promise.all([send(payload(keyA)),send(payload(keyB))]);
 expect([a.status(),b.status()].sort()).toEqual([201,409]);
 const winner=a.status()===201?a:b;
 const winningKey=a.status()===201?keyA:keyB;
 const transfer=(await winner.json()).data as {id:string;status:string};
 expect(transfer.status).toBe('sent');
 const replay=await send(payload(winningKey));
 expect(replay.status()).toBe(200);
 expect((await replay.json()).data.id).toBe(transfer.id);
 const conflicting=await send({...payload(winningKey),quantity:2});
 expect(conflicting.status()).toBe(409);
 const src=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+m.storeId);
 expect(src.data.find(x=>x.variantId===variant)?.quantity).toBe(0);
 const receive=()=>request.post('/api/v1/inventory/transfers/'+transfer.id+'/receive',{
  data:{},headers:{'x-csrf-token':m.csrfToken},
 });
 const [first,second]=await Promise.all([receive(),receive()]);
 expect([first.status(),second.status()].sort()).toEqual([200,409]);
 const destination=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+warehouse.data.id);
 expect(destination.data.find(x=>x.variantId===variant)?.quantity).toBe(1);
 expect((await receive()).status()).toBe(409);
 const all=await get<{data:Array<{id:string;status:string}>}>(request,'/inventory/transfers');
 expect(all.data.filter(x=>x.id===transfer.id)).toHaveLength(1);
});

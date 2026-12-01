import {expect,test,request as createRequest} from '@playwright/test';
import {get,post,registerMerchant} from './support';

type Item={name:string;variants:Array<{sku:string;priceMinor:number;costMinor?:number;
 initialStock?:number;stockProvided?:boolean;taxRateBps?:number;trackStock?:boolean}>};
const unique=(prefix:string)=>prefix+crypto.randomUUID().slice(0,8);
async function digest(items:Item[]):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify(items));
 const d=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(d),b=>b.toString(16).padStart(2,'0')).join('');
}
const payload=(item:Item,mode:'preserve'|'add'|'set',storeId:string,
 existingSkuMode:'strict'|'ignore'|'update'='update')=>({
 dryRun:false,storeId,existingSkuMode,stockMode:mode,products:[item]
});

test('updates preserve authoritative inventory and omitted financial settings',async({request})=>{
 const m=await registerMerchant(request,'Import Preserve');
 const sku=unique('IMP-');
 const p=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Original Product',sku,currency:'INR',priceMinor:300,costMinor:120,taxRateBps:1800
 },m);
 await post(request,'/inventory/adjustments',{
  storeId:m.storeId,variantId:p.data.variantId,delta:4,unitCostMinor:120,reason:'Four items at WAC'
 },m);
 const changed:Item={name:'Updated Display',variants:[{sku,priceMinor:500,initialStock:4,stockProvided:true}]};
 const key=crypto.randomUUID();
 const update=await post<{data:{updated:Array<{stockDelta:number}>}}>(request,'/catalog/imports',{
  ...payload(changed,'preserve',m.storeId),idempotencyKey:key
 },m,201,key);
 expect(update.data.updated[0]?.stockDelta).toBe(0);
 const inventory=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(inventory.data.find(r=>r.variantId===p.data.variantId)).toMatchObject({
  quantity:4,totalCostMinor:480
 });
 const variant=await get<{data:Array<{id:string;priceMinor:number;costMinor:number;taxRateBps:number;trackStock:number}>}>(
  request,'/variants');
 expect(variant.data.find(x=>x.id===p.data.variantId)).toMatchObject({
  priceMinor:500,costMinor:120,taxRateBps:1800
 });
});

test('absolute stock set is not addition, additive requires explicit choice and is idempotent',async({request})=>{
 const m=await registerMerchant(request,'Import Stock Modes');
 const sku=unique('STOCK-');
 const p=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Stock Modes',sku,currency:'INR',priceMinor:1000,costMinor:100,taxRateBps:0
 },m);
 await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:p.data.variantId,
  delta:10,unitCostMinor:100,reason:'Initial quantity ten'},m);
 const setItem:Item={name:'Stock Modes',variants:[{sku,priceMinor:1000,
  initialStock:13,stockProvided:true}]};
 const k1=crypto.randomUUID();
 const set=await post<{data:{stockChanges:Array<{delta:number;before:number;after:number}>}}> (
  request,'/catalog/imports',{...payload(setItem,'set',m.storeId),idempotencyKey:k1},m,201,k1);
 expect(set.data.stockChanges).toMatchObject([{delta:3,before:10,after:13}]);
 const replay=await post<{data:{stockChanges:Array<{delta:number}>}}>(
  request,'/catalog/imports',{...payload(setItem,'set',m.storeId),idempotencyKey:k1},m,200,k1);
 expect(replay.data.stockChanges[0]?.delta).toBe(3);
 // A second absolute reconciliation to the same quantity must be harmless
 // while still checking for concurrent changes at the D1 write boundary.
 const noopKey=crypto.randomUUID();
 const same:Item={name:'Stock Modes',variants:[{sku,priceMinor:1000,
  initialStock:13,stockProvided:true}]};
 await post(request,'/catalog/imports',{
  ...payload(same,'set',m.storeId),idempotencyKey:noopKey
 },m,201,noopKey);
 const adding:Item={name:'Stock Modes',variants:[{sku,priceMinor:1000,initialStock:2,stockProvided:true}]};
 const k2=crypto.randomUUID();
 await post(request,'/catalog/imports',{...payload(adding,'add',m.storeId),idempotencyKey:k2},m,201,k2);
 const stock=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(stock.data.find(x=>x.variantId===p.data.variantId)).toMatchObject({quantity:15,totalCostMinor:1500});
 const down:Item={name:'Stock Modes',variants:[{sku,priceMinor:1000,initialStock:4,stockProvided:true}]};
 const k3=crypto.randomUUID();
 await post(request,'/catalog/imports',{...payload(down,'set',m.storeId),idempotencyKey:k3},m,201,k3);
 const after=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(after.data.find(x=>x.variantId===p.data.variantId)).toMatchObject({quantity:4,totalCostMinor:400});
});

test('untracked variants with positive opening stock cannot create stock or products',async({request})=>{
 const m=await registerMerchant(request,'Untracked Import Validation');
 const sku=unique('UNTRACKED-');
 const invalid:Item={name:'Untracked imported variant',variants:[{
  sku,priceMinor:1500,trackStock:false,initialStock:5,stockProvided:true
 }]};
 const requestBody=payload(invalid,'preserve',m.storeId,'strict');
 const dryRun=await post<{data:{valid:boolean;errors:Array<{code:string}>}}>(
  request,'/catalog/imports',{...requestBody,dryRun:true},m,200);
 expect(dryRun.data.valid).toBe(false);
 expect(dryRun.data.errors).toContainEqual(expect.objectContaining({code:'UNTRACKED_OPENING_STOCK'}));
 const commit=await post<{data:{valid:boolean;errors:Array<{code:string}>}}>(
  request,'/catalog/imports',requestBody,m,200);
 expect(commit.data.valid).toBe(false);
 const variants=await get<{data:Array<{sku:string}>}>(request,'/variants',m);
 expect(variants.data.find(v=>v.sku===sku)).toBeUndefined();
});

test('job receipt survives interrupted upload and blocks a changed or foreign payload',async({request})=>{
 const m=await registerMerchant(request,'Durable Import Resume');
 const one:Item={name:'Durable One',variants:[{sku:unique('JOB-A-'),priceMinor:1000,initialStock:4}]};
 const two:Item={name:'Durable Two',variants:[{sku:unique('JOB-B-'),priceMinor:1500,initialStock:7}]};
 const hashes=[await digest([one]),await digest([two])];
 const jobInput={storeId:m.storeId,existingSkuMode:'ignore',stockMode:'preserve',batchHashes:hashes};
 const job=await post<{data:{id:string;appliedBatches:number}}>(
  request,'/catalog/import-jobs',jobInput,m,201);
 const commit=(idx:number,item:Item,key:string)=>post<{data:{created:Array<{variantId:string}>}}> (
  request,'/catalog/imports',{...payload(item,'preserve',m.storeId,'ignore'),
    jobId:job.data.id,batchIndex:idx,idempotencyKey:key},m,201,key);
 const key1=crypto.randomUUID();
 const first=await commit(0,one,key1);
 const resumed=await post<{data:{id:string;appliedBatches:number;completedBatches:number[]}}>(
  request,'/catalog/import-jobs',jobInput,m,200);
 expect(resumed.data).toMatchObject({id:job.data.id,appliedBatches:1,completedBatches:[0]});
 const anotherKey=crypto.randomUUID();
 const unchanged=await post<{data:{created:Array<{variantId:string}>}}>(
  request,'/catalog/imports',{...payload(one,'preserve',m.storeId,'ignore'),
    jobId:job.data.id,batchIndex:0,idempotencyKey:anotherKey},m,200,anotherKey);
 expect(unchanged.data.created[0]?.variantId).toBe(first.data.created[0]?.variantId);
 const forged=await request.post('/api/v1/catalog/imports',{data:{
  ...payload({...one,name:'Different product'},'preserve',m.storeId,'ignore'),
  jobId:job.data.id,batchIndex:1
 },headers:{'x-csrf-token':m.csrfToken}});
 expect(forged.status()).toBe(409);
 expect((await forged.json()).error.code).toBe('IMPORT_PLAN_CONFLICT');
 await commit(1,two,crypto.randomUUID());
 const done=await get<{data:{appliedBatches:number;totalBatches:number;completedAt:number;receipts:unknown[]}}>(
  request,'/catalog/import-jobs/'+job.data.id);
 expect(done.data).toMatchObject({appliedBatches:2,totalBatches:2});
 expect(done.data.completedAt).toBeGreaterThan(0);
 expect(done.data.receipts).toHaveLength(2);
 const foreignClient=await createRequest.newContext({baseURL:'http://localhost:8787'});
 try{
  await registerMerchant(foreignClient,'Foreign Catalog Import Tenant');
  const foreign=await foreignClient.get('/api/v1/catalog/import-jobs/'+job.data.id);
  expect(foreign.status()).toBe(404);
 }finally{await foreignClient.dispose();}
});

test('normalized SKU unique index and cross-parent mapping refuse destructive imports',async({request})=>{
 const m=await registerMerchant(request,'Import Conflicts');
 const sku=unique('CASE-');
 await post(request,'/products',{name:'Unique',sku,currency:'INR',priceMinor:500},m);
 const caseChange=await request.post('/api/v1/catalog/imports',{data:{
  dryRun:false,storeId:m.storeId,existingSkuMode:'strict',
  products:[{name:'Duplicate',variants:[{sku:sku.toLowerCase(),priceMinor:500}]}]
 },headers:{'x-csrf-token':m.csrfToken}});
 expect(caseChange.status()).toBe(200);
 expect((await caseChange.json()).data.valid).toBe(false);
 const sku2=unique('PARENT-');
 await post(request,'/products',{name:'Second Parent',sku:sku2,currency:'INR',priceMinor:500},m);
 const conflicted=await post<{data:{valid:boolean;errors:Array<{code:string}>}}>(request,
  '/catalog/imports',{dryRun:true,storeId:m.storeId,existingSkuMode:'update',
   products:[{name:'Unrelated grouped parents',variants:[{sku,priceMinor:800},{sku:sku2,priceMinor:800}]}]
 },m,200);
 expect(conflicted.data.valid).toBe(false);
 expect(conflicted.data.errors.some(e=>e.code==='CROSS_PARENT_SKU')).toBe(true);
});

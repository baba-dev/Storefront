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

test('tracking and stock mutations fail closed, including racing receipt and direct toggle',async({request})=>{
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
 const variants=await get<{data:Array<{sku:string}>}>(request,'/variants');
 expect(variants.data.find(v=>v.sku===sku)).toBeUndefined();

 // Reuse this same isolated tenant for further tracking tests to avoid
 // exhausting production-like signup rate limits in the Worker suite.
 {
 const sku=unique('TRACK-');
 const product=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Tracked Product',sku,currency:'INR',priceMinor:1100,costMinor:125,taxRateBps:0
 },m);
 const variantId=product.data.variantId;
 await post(request,'/inventory/adjustments',{
  storeId:m.storeId,variantId,delta:4,unitCostMinor:125,reason:'Initial inventory'
 },m);
 const stockBefore=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(stockBefore.data.find(x=>x.variantId===variantId)).toMatchObject({quantity:4,totalCostMinor:500});
 const denied=await request.patch('/api/v1/variants/'+variantId,{
  data:{trackStock:false},headers:{'x-csrf-token':m.csrfToken}
 });
 expect(denied.status(),await denied.text()).toBe(409);
 expect((await denied.json()).error.code).toBe('STOCK_TRACKING_IN_USE');
 const still=await get<{data:Array<{id:string;trackStock:number}>}>(request,'/variants?sku='+sku);
 expect(still.data.find(x=>x.id===variantId)?.trackStock).toBe(1);
 await post(request,'/inventory/adjustments',{
  storeId:m.storeId,variantId,delta:-4,reason:'Reconciled out for service conversion'
 },m);
 const changed=await request.patch('/api/v1/variants/'+variantId,{
  data:{trackStock:false},headers:{'x-csrf-token':m.csrfToken}
 });
 expect(changed.status(),await changed.text()).toBe(200);
 const deniedReceipt=await request.post('/api/v1/inventory/adjustments',{
  data:{storeId:m.storeId,variantId,delta:1,unitCostMinor:125,reason:'Reject untracked stock'},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(deniedReceipt.status(),await deniedReceipt.text()).toBe(409);
 expect((await deniedReceipt.json()).error.code).toBe('UNTRACKED_STOCK_MOVEMENT');
 const after=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(after.data.find(x=>x.variantId===variantId)).toMatchObject({quantity:0,totalCostMinor:0});
 }
 // SQLite must serialize the two writes: either disable tracking wins,
 // or the physical stock receipt wins, never both.
 {
 for(let n=0;n<4;n++){
  const sku=unique('RACE-');
  const product=await post<{data:{variantId:string}}>(request,'/products',{
   name:'Tracking Race '+n,sku,currency:'INR',priceMinor:1000,costMinor:140
  },m);
  const variantId=product.data.variantId;
  const [toggle,receipt]=await Promise.all([
   request.patch('/api/v1/variants/'+variantId,{
    data:{trackStock:false},headers:{'x-csrf-token':m.csrfToken}
   }),
   request.post('/api/v1/inventory/adjustments',{
    data:{storeId:m.storeId,variantId,delta:2,unitCostMinor:140,reason:'Race receipt'},
    headers:{'x-csrf-token':m.csrfToken}
   })
  ]);
  const toggleStatus=toggle.status(),receiptStatus=receipt.status();
  expect([200,409]).toContain(toggleStatus);
  expect([201,409]).toContain(receiptStatus);
  expect((toggleStatus===200)!==(receiptStatus===201)).toBe(true);
  const vars=await get<{data:Array<{id:string;trackStock:number}>}>(request,'/variants?sku='+sku);
  const balances=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
   request,'/inventory?storeId='+m.storeId);
  const tracked=vars.data.find(v=>v.id===variantId)?.trackStock;
  const balance=balances.data.find(b=>b.variantId===variantId);
  if(toggleStatus===200){
   expect(tracked).toBe(0);
   expect(balance?.quantity??0).toBe(0);
   expect(receiptStatus).toBe(409);
   expect((await receipt.json()).error.code).toBe('UNTRACKED_STOCK_MOVEMENT');
  }else{
   expect(tracked).toBe(1);
   expect(balance).toMatchObject({quantity:2,totalCostMinor:280});
   expect((await toggle.json()).error.code).toBe('STOCK_TRACKING_IN_USE');
  }
 }
 }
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

 // Explicit new physical deliveries must have their own unique persisted
 // supplier document, but retrying the original manifest never adds stock.
 const receiptSku=unique('RECEIPT-');
 const physical=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Repeatable SKU',sku:receiptSku,priceMinor:1000,costMinor:100,currency:'INR'
 },m);
 await post(request,'/inventory/adjustments',{
  storeId:m.storeId,variantId:physical.data.variantId,delta:4,unitCostMinor:100,
  reason:'Prior inventory'
 },m);
 const item:Item={name:'Repeatable SKU',variants:[{
  sku:receiptSku,priceMinor:1000,costMinor:100,initialStock:2,stockProvided:true
 }]};
 const repeatedPlan={storeId:m.storeId,existingSkuMode:'update',stockMode:'add',batchHashes:[await digest([item])]};
 const original=await post<{data:{id:string;completedBatches:number[]}}>(
  request,'/catalog/import-jobs',repeatedPlan,m,201);
 const submit=(jobId:string,key:string)=>post<{data:{updated:Array<{stockDelta:number}>}}> (
  request,'/catalog/imports',{
   ...payload(item,'add',m.storeId,'update'),jobId,batchIndex:0,idempotencyKey:key
  },m,201,key);
 await submit(original.data.id,crypto.randomUUID());
 const defaultRetry=await post<{data:{id:string;appliedBatches:number;completedBatches:number[]}}>(
  request,'/catalog/import-jobs',repeatedPlan,m,200);
 expect(defaultRetry.data).toMatchObject({id:original.data.id,appliedBatches:1,completedBatches:[0]});
 const newDeliveryURL='/api/v1/catalog/import-jobs/'+original.data.id+'/new-delivery';
 const deliveryData={deliveryReference:'INV-2026-001',confirmPhysicalReceipt:true};
 const [firstDelivery,duplicateDelivery]=await Promise.all([
  request.post(newDeliveryURL,{data:deliveryData,headers:{'x-csrf-token':m.csrfToken}}),
  request.post(newDeliveryURL,{data:deliveryData,headers:{'x-csrf-token':m.csrfToken}})
 ]);
 expect(firstDelivery.status()).toBe(201);
 expect(duplicateDelivery.status()).toBe(201);
 const firstDeliveryId=(await firstDelivery.json()).data.id as string;
 expect((await duplicateDelivery.json()).data.id).toBe(firstDeliveryId);
 expect(firstDeliveryId).not.toBe(original.data.id);
 const forgedNewBatch=await request.post('/api/v1/catalog/imports',{
  data:{...payload({...item,name:'Tampered supplier delivery'},'add',m.storeId,'update'),
   jobId:firstDeliveryId,batchIndex:0},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(forgedNewBatch.status()).toBe(409);
 expect((await forgedNewBatch.json()).error.code).toBe('IMPORT_PLAN_CONFLICT');
 const malformedReference=await request.post(newDeliveryURL,{
  data:{deliveryReference:'INV-INVALID\nREFERENCE',confirmPhysicalReceipt:true},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(malformedReference.status()).toBe(422);
 const withoutAttestation=await request.post(newDeliveryURL,{
  data:{deliveryReference:'INV-MISSING-ACK',confirmPhysicalReceipt:false},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(withoutAttestation.status()).toBe(422);
 await submit(firstDeliveryId,crypto.randomUUID());
 const replayKey=crypto.randomUUID();
 const replay=await post<{data:{updated:Array<{stockDelta:number}>}}>(
  request,'/catalog/imports',{
   ...payload(item,'add',m.storeId,'update'),jobId:firstDeliveryId,batchIndex:0,
   idempotencyKey:replayKey
  },m,200,replayKey);
 expect(replay.data.updated[0]?.stockDelta).toBe(2);
 const replayReference=await post<{data:{id:string;appliedBatches:number}}>(
  request,'/catalog/import-jobs/'+original.data.id+'/new-delivery',{
   deliveryReference:'inv-2026-001',confirmPhysicalReceipt:true
  },m,200);
 expect(replayReference.data).toMatchObject({id:firstDeliveryId,appliedBatches:1});
 const second=await post<{data:{id:string}}>(
  request,'/catalog/import-jobs/'+original.data.id+'/new-delivery',{
   deliveryReference:'INV-2026-002',confirmPhysicalReceipt:true
  },m,201);
 expect(second.data.id).not.toBe(firstDeliveryId);
 await submit(second.data.id,crypto.randomUUID());
 const summary=await get<{data:Array<{deliveryReference?:string;sourceJobId?:string}>}>(request,'/catalog/import-jobs');
 expect(summary.data.filter(x=>x.deliveryReference==='INV-2026-001')).toHaveLength(1);
 expect(summary.data.filter(x=>x.deliveryReference==='INV-2026-002')).toHaveLength(1);
 const stock=await get<{data:Array<{variantId:string;quantity:number;totalCostMinor:number}>}>(
  request,'/inventory?storeId='+m.storeId);
 expect(stock.data.find(x=>x.variantId===physical.data.variantId)).toMatchObject({
  quantity:10,totalCostMinor:1000
 });
 const incomplete=await post<{data:{id:string}}>(request,'/catalog/import-jobs',{
  ...repeatedPlan,batchHashes:[await digest([{name:'Other',variants:[{sku:unique('UNCOMMITTED-'),priceMinor:1000}]}])]
 },m,201);
 const premature=await request.post('/api/v1/catalog/import-jobs/'+incomplete.data.id+'/new-delivery',{
  data:{deliveryReference:'INV-EARLY-003',confirmPhysicalReceipt:true},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(premature.status()).toBe(409);
 expect((await premature.json()).error.code).toBe('IMPORT_SOURCE_INCOMPLETE');
 const wrongMode=await request.post('/api/v1/catalog/import-jobs/'+job.data.id+'/new-delivery',{
  data:{deliveryReference:'INV-WRONG-004',confirmPhysicalReceipt:true},
  headers:{'x-csrf-token':m.csrfToken}
 });
 expect(wrongMode.status()).toBe(422);

 const foreignClient=await createRequest.newContext({baseURL:'http://localhost:8787'});
 try{
  const outsider=await registerMerchant(foreignClient,'Foreign Catalog Import Tenant');
  const foreign=await foreignClient.get('/api/v1/catalog/import-jobs/'+job.data.id);
  expect(foreign.status()).toBe(404);
  const forgedDelivery=await foreignClient.post(newDeliveryURL,{
   data:{deliveryReference:'INV-FOREIGN-999',confirmPhysicalReceipt:true},
   headers:{'x-csrf-token':outsider.csrfToken}
  });
  expect(forgedDelivery.status()).toBe(404);
 }finally{await foreignClient.dispose();}
});

test('normalized SKU, cross-parent mapping and UPC/EAN aliases refuse destructive imports',async({request})=>{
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

 // Reuse the same tenant to stay inside the production signup rate limit.
 {
 const p=await post<{data:{variantId:string}}>(request,'/products',{
  name:'Barcode Original',sku:unique('BAR-'),priceMinor:300,costMinor:120,currency:'INR'
 },m);
 const id=p.data.variantId;
 await post(request,'/variants/'+id+'/barcode-aliases',{barcode:'036000291452',format:'upca'},m,200);
 const scan=await get<{data:Array<{id:string;barcodeAliases:string[]}>}>(request,'/variants?barcode=0036000291452');
 expect(scan.data).toHaveLength(1);
 expect(scan.data[0]).toMatchObject({id,barcodeAliases:['036000291452']});
 const conflictSku=unique('CONFLICT-');
 const key=crypto.randomUUID();
 const conflicting={storeId:m.storeId,existingSkuMode:'strict',stockMode:'add',
  products:[{name:'Conflicting item',variants:[{sku:conflictSku,barcode:'0036000291452',priceMinor:400,initialStock:1,stockProvided:true}]}]};
 const preview=await post<{data:{valid:boolean;errors:Array<{code:string}>}}>(request,
  '/catalog/imports',{...conflicting,dryRun:true},m,200);
 expect(preview.data.valid).toBe(false);
 expect(preview.data.errors).toContainEqual(expect.objectContaining({code:'SCAN_CODE_CONFLICT'}));
 const response=await post<{data:{valid:boolean;errors:Array<{code:string}>}}>(request,
  '/catalog/imports',{...conflicting,dryRun:false,idempotencyKey:key},m,200,key);
 expect(response.data.valid).toBe(false);
 expect(response.data.errors).toContainEqual(expect.objectContaining({code:'SCAN_CODE_CONFLICT'}));
 const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+m.storeId);
 expect(stock.data.find(x=>x.variantId===id)?.quantity??0).toBe(0);
 expect((await get<{data:Array<{id:string}>}>(request,'/variants?sku='+conflictSku)).data).toHaveLength(0);
 }
});

 test('register catalog pages are bounded, searchable and store scoped',async({request})=>{
  const m=await registerMerchant(request,'Register Catalog Pages');
  const prefix=unique('SEARCH-');
  for(let i=0;i<3;i++)await post(request,'/products',{name:prefix+' '+i,sku:prefix+'-'+i,currency:'INR',priceMinor:100,taxRateBps:0},m,201);
  const start='/pos/bootstrap?paged=1&limit=2&storeId='+m.storeId+'&search='+encodeURIComponent(prefix);
  type P={data:{products:Array<{variants:Array<{id:string}>}>;nextCursor:string|null}};
  const first=await get<P>(request,start);expect(first.data.products.flatMap(p=>p.variants)).toHaveLength(2);expect(first.data.nextCursor).toBeTruthy();
  const second=await get<P>(request,start+'&cursor='+first.data.nextCursor);expect(second.data.products.flatMap(p=>p.variants)).toHaveLength(1);expect(second.data.nextCursor).toBeNull();
  expect(new Set([...first.data.products,...second.data.products].flatMap(p=>p.variants.map(v=>v.id))).size).toBe(3);
  expect((await request.get('/api/v1/pos/bootstrap?paged=1&storeId='+crypto.randomUUID())).status()).toBe(404);
 });

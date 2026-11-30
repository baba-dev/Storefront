import {createHmac} from 'node:crypto';
import {expect,test,type APIRequestContext} from '@playwright/test';
import {get,post,registerMerchant,type Merchant} from './support';
async function mockControl(api:APIRequestContext,m:Merchant,kind:string,value:unknown={}){
 const response=await post<{data:any}>(api,'/integrations/woocommerce/__fixture',{kind,payload:value},m,200);
 return response.data;
}
async function work(api:APIRequestContext,m:Merchant,rounds=5,allowFailure=false){
 for(let i=0;i<rounds;i++){
  const p=await post<{data:{processed:number;failed:number}}>(api,'/integrations/woocommerce/process',
   {budget:12},m,200);
  if(!allowFailure)expect(p.data.failed,'Woo process errors on round '+i).toBe(0);
 }
}
async function webhook(api:APIRequestContext,connectionId:string,secret:string,topic:string,id:number,delivery:string){
 const raw=JSON.stringify({id});
 const sig=createHmac('sha256',secret).update(raw).digest('base64');
 return api.post('/api/v1/webhooks/woocommerce/'+connectionId,{
  data:raw,headers:{
   'content-type':'application/json','x-wc-webhook-topic':topic,
   'x-wc-webhook-signature':sig,'x-wc-webhook-delivery-id':delivery
  }
 });
}
test.describe('WooCommerce 2.0 · signed local provider ↔ actual Worker + D1',()=>{
 test('variable mappings, order replay, absolute stock, outages and operator-approved restock',async({request})=>{
  const owner=await registerMerchant(request,'Woo Two Way');
  await mockControl(request,owner,'reset');
  const connection=await post<{data:{id:string;webhookSecret:string;syncState:string}}>(
   request,'/integrations/woocommerce/connect',{
    url:'https://shop.example.com',consumerKey:'ck_test_1234567890',consumerSecret:'cs_test_1234567890',
    fulfillmentStoreId:owner.storeId
   },owner,201);
  const conn=connection.data;
  expect(conn.syncState).toBe('paused');
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner);
  const mappings=await get<{data:Array<{id:string;remoteProductId:number;remoteVariationId:number;
   state:string;localVariantId:string|null;remotePriceMinor:number}>}>(
    request,'/integrations/woocommerce/mappings');
  expect(mappings.data.map(x=>x.remoteVariationId).sort()).toEqual([401,402]);
  expect(mappings.data.every(x=>x.state==='pending')).toBe(true);
  const byVariation=new Map<number,string>();
  for(const mapping of mappings.data){
   const approved=await post<{data:{localVariantId:string;state:string}}>(
    request,'/integrations/woocommerce/mappings/'+mapping.id+'/approve',{},owner,200);
   expect(approved.data.state).toBe('approved');
   byVariation.set(mapping.remoteVariationId,approved.data.localVariantId);
   await post(request,'/inventory/adjustments',{
    storeId:owner.storeId,variantId:approved.data.localVariantId,delta:5,reason:'Woo fixture stock'
   },owner,201);
  }
  await post(request,'/integrations/woocommerce/resume',{},owner,200);
  await work(request,owner);
  const firstRemote=await mockControl(request,owner,'state');
  expect(firstRemote.stocks).toMatchObject({'401':5,'402':5});

  const originalOrder={
   id:501,status:'processing',currency:'INR',total:'243.00',
   date_created_gmt:new Date().toISOString().slice(0,19),
   line_items:[
    {id:901,product_id:301,variation_id:401,quantity:1},
    {id:902,product_id:301,variation_id:402,quantity:1}
   ],refunds:[]
  };
  await mockControl(request,owner,'order',originalOrder);
  const initial=await webhook(request,conn.id,conn.webhookSecret,'order.created',501,'delivery-501');
  expect(initial.status()).toBe(202);
  const repeat=await webhook(request,conn.id,conn.webhookSecret,'order.created',501,'delivery-501');
  expect(repeat.status()).toBe(200);
  const signatureDenied=await request.post('/api/v1/webhooks/woocommerce/'+conn.id,{
   data:JSON.stringify({id:501}),headers:{'content-type':'application/json',
    'x-wc-webhook-topic':'order.created','x-wc-webhook-signature':'not-a-valid-hmac'}
  });
  expect(signatureDenied.status()).toBe(401);
  await work(request,owner,7);
  let lines=await get<{data:Array<{remoteLineId:string;variantId:string;appliedQuantity:number}>}>(
   request,'/integrations/woocommerce/orders/501');
  expect(lines.data.map(x=>[x.remoteLineId,x.appliedQuantity]).sort()).toEqual([['901',1],['902',1]]);
  const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(
   request,'/inventory?storeId='+owner.storeId);
  expect(stock.data.find(x=>x.variantId===byVariation.get(401))?.quantity).toBe(4);
  expect(stock.data.find(x=>x.variantId===byVariation.get(402))?.quantity).toBe(4);
  const remoteAfter=await mockControl(request,owner,'state');
  expect(remoteAfter.stocks).toMatchObject({'401':4,'402':4});

  const changed=await webhook(request,conn.id,conn.webhookSecret,'order.updated',501,'delivery-502');
  expect(changed.status()).toBe(202);
  await work(request,owner,5);
  lines=await get(request,'/integrations/woocommerce/orders/501');
  expect(lines.data.every(x=>x.appliedQuantity===1)).toBe(true);

  // A variation price edit updates exactly the mapped variant, not its sibling.
  await mockControl(request,owner,'variation',{id:401,price:'119.00',sku:'COTTON-BLUE'});
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner,5);
  const variants=await get<{data:Array<{id:string;priceMinor:number}>}>(request,'/variants');
  expect(variants.data.find(v=>v.id===byVariation.get(401))?.priceMinor).toBe(11900);
  expect(variants.data.find(v=>v.id===byVariation.get(402))?.priceMinor).toBe(12500);

  // Upstream failure is visible as a retry, without extra physical stock effects.
  await mockControl(request,owner,'fail',{put:1});
  await post(request,'/inventory/adjustments',{
   storeId:owner.storeId,variantId:byVariation.get(401),delta:1,reason:'New receiving'
  },owner,201);
  await work(request,owner,2,true);
  const diagnostic=await get<{data:{outbox:Array<{state:string;count:number}>}}>(
   request,'/integrations/woocommerce/diagnostics');
  expect(diagnostic.data.outbox.some(s=>s.state==='retry'&&s.count>0)).toBe(true);
  await post(request,'/integrations/woocommerce/push-stock',{limit:25},owner,202);
  await work(request,owner,5);
  const synced=await mockControl(request,owner,'state');
  expect(synced.stocks['401']).toBe(5);

  // Woo cancellation is NOT proof goods were physically returned.
  await mockControl(request,owner,'order',{...originalOrder,status:'cancelled'});
  expect((await webhook(request,conn.id,conn.webhookSecret,'order.updated',501,'delivery-503')).status()).toBe(202);
  await work(request,owner,4);
  const holding=await get<{data:Array<{remoteLineId:string;appliedQuantity:number}>}>(
   request,'/integrations/woocommerce/orders/501');
  expect(holding.data.every(x=>x.appliedQuantity===1)).toBe(true);
  for(const line of holding.data)await post(request,
   '/integrations/woocommerce/orders/501/lines/'+line.remoteLineId+'/restock',{quantity:1},owner,200);
  await work(request,owner,7);
  const released=await get<{data:Array<{appliedQuantity:number}>}>(
   request,'/integrations/woocommerce/orders/501');
  expect(released.data.every(x=>x.appliedQuantity===0)).toBe(true);
  const finalStock=await get<{data:Array<{variantId:string;quantity:number}>}>(
   request,'/inventory?storeId='+owner.storeId);
  expect(finalStock.data.find(x=>x.variantId===byVariation.get(401))?.quantity).toBe(6);
  expect(finalStock.data.find(x=>x.variantId===byVariation.get(402))?.quantity).toBe(5);
  const finalRemote=await mockControl(request,owner,'state');
  expect(finalRemote.stocks).toMatchObject({'401':6,'402':5});
  // Cancellation notifications and periodic reconciliation must never replay a restock.
  expect((await webhook(request,conn.id,conn.webhookSecret,'order.updated',501,
   'delivery-504')).status()).toBe(202);
  await work(request,owner,6);
  const repeatRemote=await mockControl(request,owner,'state');
  expect(repeatRemote.stocks).toMatchObject({'401':6,'402':5});
  const repeatLocal=await get<{data:Array<{variantId:string;quantity:number}>}>(
   request,'/inventory?storeId='+owner.storeId);
  expect(repeatLocal.data.find(x=>x.variantId===byVariation.get(401))?.quantity).toBe(6);
  expect(repeatLocal.data.find(x=>x.variantId===byVariation.get(402))?.quantity).toBe(5);
  expect((await get<{data:Array<{externalOrderId:string}>}>(request,
   '/integrations/woocommerce/orders')).data.filter(o=>o.externalOrderId==='501')).toHaveLength(1);
 });
 test('unreviewed mappings never activate inventory writes',async({request})=>{
  const owner=await registerMerchant(request,'Woo Pending Review');
  await mockControl(request,owner,'reset');
  await post(request,'/integrations/woocommerce/connect',{
   url:'https://shop.example.com',consumerKey:'ck_test_1234567890',
   consumerSecret:'cs_test_1234567890',fulfillmentStoreId:owner.storeId
  },owner,201);
  const denied=await post<{error:{code:string}}>(request,'/integrations/woocommerce/resume',{},
   owner,422);
  expect(denied.error.code).toBe('MAPPING_REVIEW_REQUIRED');
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner,4);
  const status=await get<{data:{syncState:string;pendingMappings:number}}>(
   request,'/integrations/woocommerce/status');
  expect(status.data.syncState).toBe('paused');
  expect(status.data.pendingMappings).toBe(2);
 });
 test('webhook rotation invalidates old signatures and reconnect disables earlier endpoints',async({request})=>{
  const owner=await registerMerchant(request,'Woo Credential Rotation');
  await mockControl(request,owner,'reset');
  const details={url:'https://shop.example.com',consumerKey:'ck_test_1234567890',
   consumerSecret:'cs_test_1234567890',fulfillmentStoreId:owner.storeId};
  const first=await post<{data:{id:string;webhookSecret:string}}>(request,
   '/integrations/woocommerce/connect',details,owner,201);
  const old=first.data;
  const rotated=await post<{data:{webhookEndpoint:string;webhookSecret:string}}>(
   request,'/integrations/woocommerce/rotate-webhook-secret',{},owner,200);
  expect(rotated.data.webhookSecret).not.toBe(old.webhookSecret);
  expect((await webhook(request,old.id,old.webhookSecret,'product.updated',301,
   'old-signature-after-rotation')).status()).toBe(401);
  expect((await webhook(request,old.id,rotated.data.webhookSecret,'product.updated',301,
   'new-signature-after-rotation')).status()).toBe(202);

  // Leave a discovery job and a signed webhook queued on the old connection;
  // replacing credentials must make BOTH incapable of changing new catalog.
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  const replacement=await post<{data:{id:string;syncState:string;webhookSecret:string}}>(request,
   '/integrations/woocommerce/connect',details,owner,201);
  expect(replacement.data.id).not.toBe(old.id);
  expect(replacement.data.syncState).toBe('paused');
  const stale=await post<{data:{processed:number;failed:number}}>(
   request,'/integrations/woocommerce/process',{budget:12},owner,200);
  expect(stale.data.processed,'Superseded inbox and discovery jobs must not execute').toBe(0);
  expect(stale.data.failed).toBe(0);
  const newMappings=await get<{data:Array<{remoteProductId:number}>}>(
   request,'/integrations/woocommerce/mappings');
  expect(newMappings.data,'Old provider discovery must not write mappings').toHaveLength(0);
  const obsolete=await webhook(request,old.id,rotated.data.webhookSecret,
   'product.updated',301,'old-connection-after-reconnect');
  expect(obsolete.status()).toBe(404);
  const activeStatus=await get<{data:{id:string;syncState:string}}>(
   request,'/integrations/woocommerce/status');
  expect(activeStatus.data).toMatchObject({id:replacement.data.id,syncState:'paused'});
  expect((await webhook(request,replacement.data.id,replacement.data.webhookSecret,
   'product.updated',301,'new-connection')).status()).toBe(202);
 });

 test('historical Woo paid orders stay visible but never double-deduct first-activation stock',async({request})=>{
  const owner=await registerMerchant(request,'Woo Historical Baseline');
  await mockControl(request,owner,'reset');
  const conn=await post<{data:{id:string;webhookSecret:string}}>(request,
   '/integrations/woocommerce/connect',{
    url:'https://shop.example.com',consumerKey:'ck_test_1234567890',
    consumerSecret:'cs_test_1234567890',fulfillmentStoreId:owner.storeId
   },owner,201);
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner);
  const links=await get<{data:Array<{id:string;remoteVariationId:number}>}>(
   request,'/integrations/woocommerce/mappings');
  const blue=links.data.find(x=>x.remoteVariationId===401);
  expect(blue).toBeTruthy();
  const mapping=await post<{data:{localVariantId:string}}>(request,
   '/integrations/woocommerce/mappings/'+blue!.id+'/approve',{},owner,200);
  await post(request,'/inventory/adjustments',{
   storeId:owner.storeId,variantId:mapping.data.localVariantId,delta:5,
   reason:'Already reconciled Woo stock baseline'
  },owner,201);
  await post(request,'/integrations/woocommerce/resume',{},owner,200);
  await work(request,owner);
  const historical={
   id:777,status:'completed',currency:'INR',total:'118.00',
   date_created_gmt:'2020-01-02T00:00:00',
   line_items:[{id:1777,product_id:301,variation_id:401,quantity:1}],refunds:[]
  };
  await mockControl(request,owner,'order',historical);
  const delivered=await webhook(request,conn.data.id,conn.data.webhookSecret,
   'order.created',777,'historical-777');
  expect(delivered.status()).toBe(202);
  await work(request,owner,5);
  const orders=await get<{data:Array<{externalOrderId:string;stockState:string}>}>(
   request,'/integrations/woocommerce/orders');
  expect(orders.data.find(o=>o.externalOrderId==='777')?.stockState).toBe('not_mapped');
  const conflicts=await get<{data:Array<{code:string;remoteOrderId:string}>}>(
   request,'/integrations/woocommerce/conflicts');
  expect(conflicts.data.some(x=>x.remoteOrderId==='777'&&x.code==='HISTORICAL_ORDER_STOCK_BASELINE')).toBe(true);
  const balance=await get<{data:Array<{variantId:string;quantity:number}>}>(
   request,'/inventory?storeId='+owner.storeId);
  expect(balance.data.find(x=>x.variantId===mapping.data.localVariantId)?.quantity).toBe(5);
  const effects=await get<{data:Array<{appliedQuantity:number}>}>(
   request,'/integrations/woocommerce/orders/777');
  expect(effects.data).toHaveLength(0);
 });

 test('order line edits after partial restock never return stock twice',async({request})=>{
  const owner=await registerMerchant(request,'Woo Order Edit Stock Invariant');
  await mockControl(request,owner,'reset');
  const c=await post<{data:{id:string;webhookSecret:string}}>(request,
   '/integrations/woocommerce/connect',{
    url:'https://shop.example.com',consumerKey:'ck_test_1234567890',
    consumerSecret:'cs_test_1234567890',fulfillmentStoreId:owner.storeId
   },owner,201);
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner,6);
  const mappings=await get<{data:Array<{id:string;remoteVariationId:number}>}>(
   request,'/integrations/woocommerce/mappings');
  const blue=mappings.data.find(x=>x.remoteVariationId===401);
  expect(blue).toBeDefined();
  const mapping=await post<{data:{localVariantId:string}}>(request,
   '/integrations/woocommerce/mappings/'+blue!.id+'/approve',{},owner,200);
  await post(request,'/inventory/adjustments',{
   storeId:owner.storeId,variantId:mapping.data.localVariantId,delta:10,reason:'Starting stock'
  },owner,201);
  await post(request,'/integrations/woocommerce/resume',{},owner,200);
  await work(request,owner,8);
  const order={
   id:701,status:'processing',currency:'INR',total:'236.00',
   date_created_gmt:new Date().toISOString().slice(0,19),
   line_items:[{id:801,product_id:301,variation_id:401,quantity:2}],refunds:[]
  };
  await mockControl(request,owner,'order',order);
  expect((await webhook(request,c.data.id,c.data.webhookSecret,
   'order.created',701,'gross-edit-1')).status()).toBe(202);
  await work(request,owner,6);
  const balance=async()=>{
   const values=await get<{data:Array<{variantId:string;quantity:number}>}>(
    request,'/inventory?storeId='+owner.storeId);
   return values.data.find(x=>x.variantId===mapping.data.localVariantId)?.quantity;
  };
  expect(await balance()).toBe(8);

  // A genuine physical return of one unit, on a cancelled order.
  await mockControl(request,owner,'order',{...order,status:'cancelled'});
  expect((await webhook(request,c.data.id,c.data.webhookSecret,
   'order.updated',701,'gross-edit-2')).status()).toBe(202);
  await work(request,owner,6);
  await post(request,'/integrations/woocommerce/orders/701/lines/801/restock',
   {quantity:1},owner,200);
  await work(request,owner,6);
  expect(await balance()).toBe(9);

  // Woo reopens this order and sells one additional unit under the same line ID.
  const expanded={...order,total:'354.00',
   line_items:[{...order.line_items[0],quantity:3}]};
  await mockControl(request,owner,'order',expanded);
  expect((await webhook(request,c.data.id,c.data.webhookSecret,
   'order.updated',701,'gross-edit-3')).status()).toBe(202);
  await work(request,owner,6);
  expect(await balance()).toBe(8);
  let line=await get<{data:Array<{appliedQuantity:number;grossAppliedQuantity:number;
   restockApprovedQuantity:number}>}>(request,'/integrations/woocommerce/orders/701');
  expect(line.data).toHaveLength(1);
  expect(line.data[0]).toMatchObject({
   appliedQuantity:2,grossAppliedQuantity:3,restockApprovedQuantity:1
  });

  // Cancellation cannot return the NEW unit using the old single-unit approval.
  await mockControl(request,owner,'order',{...expanded,status:'cancelled'});
  expect((await webhook(request,c.data.id,c.data.webhookSecret,
   'order.updated',701,'gross-edit-4')).status()).toBe(202);
  await work(request,owner,6);
  expect(await balance()).toBe(8);
  await post(request,'/integrations/woocommerce/orders/701/lines/801/restock',
   {quantity:2},owner,200);
  await work(request,owner,6);
  expect(await balance()).toBe(9);
  expect((await webhook(request,c.data.id,c.data.webhookSecret,
   'order.updated',701,'gross-edit-5')).status()).toBe(202);
  await work(request,owner,6);
  expect(await balance()).toBe(9);
  line=await get(request,'/integrations/woocommerce/orders/701');
  expect(line.data[0]).toMatchObject({
   appliedQuantity:1,grossAppliedQuantity:3,restockApprovedQuantity:2
  });
 });

 test('Woo stock unmanaged variations are never silently enabled or overwritten',async({request})=>{
  const owner=await registerMerchant(request,'Woo Remote Stock Ownership');
  await mockControl(request,owner,'reset');
  await mockControl(request,owner,'variation',{id:401,price:'118.00',
   sku:'COTTON-BLUE',manage_stock:false});
  const conn=await post<{data:{id:string}}>(request,'/integrations/woocommerce/connect',{
   url:'https://shop.example.com',consumerKey:'ck_test_1234567890',
   consumerSecret:'cs_test_1234567890',fulfillmentStoreId:owner.storeId
  },owner,201);
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner,6);
  const items=await get<{data:Array<{id:string;remoteVariationId:number;remoteStockMode:string}>}>(
   request,'/integrations/woocommerce/mappings');
  const unmanaged=items.data.find(x=>x.remoteVariationId===401);
  expect(unmanaged?.remoteStockMode).toBe('unmanaged');
  const approval=await post<{data:{localVariantId:string}}>(
   request,'/integrations/woocommerce/mappings/'+unmanaged!.id+'/approve',{},owner,200);
  await post(request,'/inventory/adjustments',{
   storeId:owner.storeId,variantId:approval.data.localVariantId,
   delta:8,reason:'Local stock for unmanaged Woo item'
  },owner,201);
  await post(request,'/integrations/woocommerce/resume',{},owner,200);
  await work(request,owner,6);
  let remote=await mockControl(request,owner,'state');
  expect(remote.stocks['401'],'Unmanaged Woo stock must not be touched').toBe(5);
  await post(request,'/inventory/adjustments',{
   storeId:owner.storeId,variantId:approval.data.localVariantId,
   delta:1,reason:'Local receipt while Woo unmanaged'
  },owner,201);
  await work(request,owner,6);
  remote=await mockControl(request,owner,'state');
  expect(remote.stocks['401'],'Unmanaged Woo stock must not be touched').toBe(5);

  // Merchant changes the Woo variation to variation-managed and explicitly
  // initiates stock sync; only then may the absolute quantity be published.
  await mockControl(request,owner,'variation',{id:401,price:'118.00',
   sku:'COTTON-BLUE',manage_stock:true});
  await post(request,'/integrations/woocommerce/sync',{page:1},owner,202);
  await work(request,owner,6);
  const remapped=await get<{data:Array<{id:string;remoteStockMode:string}>}>(
   request,'/integrations/woocommerce/mappings');
  expect(remapped.data.find(x=>x.id===unmanaged!.id)?.remoteStockMode).toBe('variation');
  await post(request,'/integrations/woocommerce/push-stock',{limit:25},owner,202);
  await work(request,owner,6);
  remote=await mockControl(request,owner,'state');
  expect(remote.stocks['401']).toBe(9);
 });

});

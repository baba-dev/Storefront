import { expect, test } from '@playwright/test';
import { checkoutPayload, createStockedVariant, get, openRegister, post, put, registerMerchant } from './support';

test.describe('Phase N retail inventory intelligence · real Worker + D1',()=>{
  test('durable blind count requires submission and posts one atomic approved discrepancy',async({request})=>{
    const merchant=await registerMerchant(request,'Inventory Count');
    const variantId=await createStockedVariant(request,merchant,5);
    const created=await post<{data:{id:string;status:string;lines:Array<{variantId:string;expectedQuantity:number}>}}>(request,'/inventory/counts',{
      storeId:merchant.storeId,kind:'cycle',name:'Phone shelf cycle count',variantIds:[variantId],
    },merchant);
    expect(created.data.status).toBe('draft');
    expect(created.data.lines).toEqual([expect.objectContaining({variantId,expectedQuantity:5})]);

    const patch=await request.patch(`/api/v1/inventory/counts/${created.data.id}/lines/${variantId}`,{
      data:{countedQuantity:3},headers:{'x-csrf-token':merchant.csrfToken},
    });
    expect(patch.status(),await patch.text()).toBe(200);
    const submitted=await post<{data:{status:string}}>(request,`/inventory/counts/${created.data.id}/submit`,{},merchant,200);
    expect(submitted.data.status).toBe('submitted');
    const before=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+merchant.storeId);
    expect(before.data.find(r=>r.variantId===variantId)?.quantity).toBe(5);

    const approved=await post<{data:{status:string}}>(request,`/inventory/counts/${created.data.id}/approve`,{},merchant,200);
    expect(approved.data.status).toBe('approved');
    const after=await get<{data:Array<{variantId:string;quantity:number}>}>(request,'/inventory?storeId='+merchant.storeId);
    expect(after.data.find(r=>r.variantId===variantId)?.quantity).toBe(3);
    const movements=await get<{data:Array<{reason:string;referenceId:string;delta:number}>}>(request,`/inventory/movements?storeId=${merchant.storeId}&variantId=${variantId}`);
    expect(movements.data).toContainEqual(expect.objectContaining({reason:'inventory_count',referenceId:created.data.id,delta:-2}));
    const replay=await post<{data:{status:string}}>(request,`/inventory/counts/${created.data.id}/approve`,{},merchant,200);
    expect(replay.data.status).toBe('approved');
  });

  test('reorder policy accounts for stock and snoozes an advisory alert without creating a PO',async({request})=>{
    const merchant=await registerMerchant(request,'Reorder Guidance');
    const variantId=await createStockedVariant(request,merchant,2);
    const policy=await request.put(`/api/v1/inventory/reorder-policies/${variantId}`,{
      data:{storeId:merchant.storeId,reorderPoint:5,targetStock:12,leadTimeDays:7,safetyStock:1,enabled:true},
      headers:{'x-csrf-token':merchant.csrfToken},
    });
    expect(policy.status(),await policy.text()).toBe(200);
    const suggestions=await get<{data:Array<{variantId:string;onHand:number;suggestedQuantity:number;alert:boolean}>}>(request,`/inventory/reorder-suggestions?storeId=${merchant.storeId}`);
    expect(suggestions.data.find(r=>r.variantId===variantId)).toEqual(expect.objectContaining({onHand:2,suggestedQuantity:10,alert:true}));
    await post(request,`/inventory/alerts/${variantId}/snooze`,{storeId:merchant.storeId,hours:24},merchant,200);
    const snoozed=await get<{data:Array<{variantId:string;alert:boolean}>}>(request,`/inventory/reorder-suggestions?storeId=${merchant.storeId}`);
    expect(snoozed.data.find(r=>r.variantId===variantId)?.alert).toBe(false);
    expect((await get<{data:unknown[]}>(request,'/purchase-orders')).data).toHaveLength(0);
  });

  test('bulk catalog preview commits atomically and replays by idempotency key',async({request})=>{
    const merchant=await registerMerchant(request,'Bulk Catalog');
    const a=await createStockedVariant(request,merchant,1),b=await createStockedVariant(request,merchant,1);
    const edit={variantIds:[a,b],price:{mode:'percent',basisPoints:1000},cost:{mode:'keep'}};
    const preview=await post<{data:{rows:Array<{variantId:string;catalogVersion:number;priceMinor:number;newPriceMinor:number}>}}>(request,'/catalog/bulk-updates/preview',edit,merchant,200);
    expect(preview.data.rows).toHaveLength(2);
    expect(preview.data.rows.every(r=>r.priceMinor===2500&&r.newPriceMinor===2750)).toBe(true);
    const expectedVersions=Object.fromEntries(preview.data.rows.map(r=>[r.variantId,r.catalogVersion]));
    const key=crypto.randomUUID();
    const committed=await post<{data:{operationId:string;updatedCount:number}}>(request,'/catalog/bulk-updates',{...edit,expectedVersions,idempotencyKey:key},merchant,201,key);
    expect(committed.data.updatedCount).toBe(2);
    const replay=await post<{data:{operationId:string}}>(request,'/catalog/bulk-updates',{...edit,expectedVersions,idempotencyKey:key},merchant,200,key);
    expect(replay.data.operationId).toBe(committed.data.operationId);
    const staleKey=crypto.randomUUID();
    const stale=await post<{error:{code:string}}>(request,'/catalog/bulk-updates',{...edit,expectedVersions,idempotencyKey:staleKey},merchant,409,staleKey);
    expect(stale.error.code).toBe('CATALOG_BULK_STALE');
  });

  test('serialized checkout binds the exact unit and warranty snapshot atomically',async({request})=>{
    const merchant=await registerMerchant(request,'Serial Retail');
    const variantId=await createStockedVariant(request,merchant,2);
    const registered=await post<{data:{created:Array<{id:string;identifier:string}>}}>(request,'/inventory/serials',{
      storeId:merchant.storeId,variantId,kind:'imei',identifiers:['356938035643809','490154203237518'],warrantyMonths:24,
    },merchant);
    const serial=registered.data.created[0]!;
    const lookup=await get<{data:{id:string;selectedSerialItem:{id:string;identifier:string}}> }>(request,'/inventory/serials/lookup?code=356938035643809');
    expect(lookup.data.id).toBe(variantId);expect(lookup.data.selectedSerialItem.id).toBe(serial.id);
    const shift=await openRegister(request,merchant);
    const missing=checkoutPayload(shift,variantId,1);
    const rejected=await post<{error:{code:string}}>(request,'/checkout',missing,merchant,422,missing.idempotencyKey);
    expect(rejected.error.code).toBe('SERIAL_REQUIRED');
    const sale=checkoutPayload(shift,variantId,1);
    sale.lines[0]={...sale.lines[0]!,serialItemIds:[serial.id]} as typeof sale.lines[0];
    const committed=await post<{data:{id:string}}>(request,'/checkout',sale,merchant,201,sale.idempotencyKey);
    const detail=await get<{data:{items:Array<{serials:Array<{id:string;identifier:string;warrantyExpiresAt:number}>}>}}>(request,'/orders/'+committed.data.id);
    expect(detail.data.items[0]?.serials[0]).toEqual(expect.objectContaining({id:serial.id,identifier:'356938035643809'}));
    const serials=await get<{data:Array<{id:string;status:string;soldOrderId:string;warrantyExpiresAt:number}>}>(request,`/inventory/serials?storeId=${merchant.storeId}`);
    expect(serials.data.find(s=>s.id===serial.id)).toEqual(expect.objectContaining({status:'sold',soldOrderId:committed.data.id}));
  });

  test('batch checkout consumes non-expired stock in FEFO order',async({request})=>{
    const merchant=await registerMerchant(request,'Batch Retail');
    const variantId=await createStockedVariant(request,merchant,3),day=86400,ts=Math.floor(Date.now()/1000);
    await post(request,'/inventory/batches',{storeId:merchant.storeId,variantId,batchNumber:'LATE',quantity:1,expiryAt:ts+60*day},merchant);
    await post(request,'/inventory/batches',{storeId:merchant.storeId,variantId,batchNumber:'EARLY',quantity:1,expiryAt:ts+10*day},merchant);
    await post(request,'/inventory/batches',{storeId:merchant.storeId,variantId,batchNumber:'NO-EXPIRY',quantity:1},merchant);
    const shift=await openRegister(request,merchant),sale=checkoutPayload(shift,variantId,1);
    const committed=await post<{data:{id:string}}>(request,'/checkout',sale,merchant,201,sale.idempotencyKey);
    const order=await get<{data:{items:Array<{batches:Array<{batchNumber:string;quantity:number}>}>}}>(request,'/orders/'+committed.data.id);
    expect(order.data.items[0]?.batches.map(batch=>batch.batchNumber)).toEqual(['EARLY']);
    const batches=await get<{data:Array<{batchNumber:string;quantity:number;status:string}>}>(request,`/inventory/batches?storeId=${merchant.storeId}`);
    expect(batches.data.find(batch=>batch.batchNumber==='EARLY')).toEqual(expect.objectContaining({quantity:0,status:'exhausted'}));
    expect(batches.data.find(batch=>batch.batchNumber==='LATE')).toEqual(expect.objectContaining({quantity:1,status:'active'}));
    expect(batches.data.find(batch=>batch.batchNumber==='NO-EXPIRY')).toEqual(expect.objectContaining({quantity:1,status:'active'}));
  });

  test('scale barcode sells fixed-point weighted stock without floating money',async({request})=>{
    const merchant=await registerMerchant(request,'Weighted Retail');
    const product=await post<{data:{variantId:string}}>(request,'/products',{name:'Loose almonds',sku:'ALMOND-KG',priceMinor:2500,currency:'INR',taxRateBps:0},merchant);
    const variantId=product.data.variantId,plu='12345';
    await put(request,'/catalog/variants/'+variantId+'/measurement',{mode:'weighted',unit:'kg',scalePlu:plu,quantityStep:5},merchant);
    await post(request,'/inventory/adjustments',{storeId:merchant.storeId,variantId,delta:2500,reason:'Weighted fixture',totalCostMinor:3000},merchant);
    const base='21'+plu+'00750',sum=[...base].reduce((n,ch,i)=>n+Number(ch)*(i%2===0?1:3),0),code=base+String((10-sum%10)%10);
    const lookup=await get<{data:{id:string;selectedQuantity:number;quantityScale:number;priceBasisQuantity:number}}>(request,'/inventory/scale-lookup?code='+code);
    expect(lookup.data).toMatchObject({id:variantId,selectedQuantity:750,quantityScale:1000,priceBasisQuantity:1000});
    const shift=await openRegister(request,merchant),key=crypto.randomUUID();
    const sale={registerSessionId:shift,idempotencyKey:key,lines:[{variantId,quantity:750}],tender:{method:'cash',amountMinor:1875}};
    const committed=await post<{data:{id:string;totalMinor:number}}>(request,'/checkout',sale,merchant,201,key);
    expect(committed.data.totalMinor).toBe(1875);
    const order=await get<{data:{items:Array<{quantity:number;quantityScale:number;priceBasisQuantity:number;unit:string;totalMinor:number}>}}>(request,'/orders/'+committed.data.id);
    expect(order.data.items[0]).toMatchObject({quantity:750,quantityScale:1000,priceBasisQuantity:1000,unit:'kg',totalMinor:1875});
    const stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,`/inventory?storeId=${merchant.storeId}`);
    expect(stock.data.find(row=>row.variantId===variantId)?.quantity).toBe(1750);
  });

  test('bundle sale and return consume and restore component stock atomically',async({request})=>{
    const merchant=await registerMerchant(request,'Bundle Retail');
    const componentA=await createStockedVariant(request,merchant,10),componentB=await createStockedVariant(request,merchant,12);
    const bundle=await post<{data:{variantId:string}}>(request,'/products',{name:'Retail starter kit',sku:'KIT-START',priceMinor:6000,currency:'INR',taxRateBps:0},merchant);
    await put(request,'/catalog/variants/'+bundle.data.variantId+'/bundle',{components:[{variantId:componentA,quantity:2},{variantId:componentB,quantity:3}]},merchant);
    const shift=await openRegister(request,merchant),key=crypto.randomUUID();
    const sale={registerSessionId:shift,idempotencyKey:key,lines:[{variantId:bundle.data.variantId,quantity:2}],tender:{method:'cash',amountMinor:12000}};
    const committed=await post<{data:{id:string}}>(request,'/checkout',sale,merchant,201,key);
    const order=await get<{data:{items:Array<{id:string;bundleComponents:Array<{variantId:string;quantityPerBundle:number;totalQuantity:number}>}>}}>(request,'/orders/'+committed.data.id);
    expect(order.data.items[0]?.bundleComponents).toEqual(expect.arrayContaining([
      expect.objectContaining({variantId:componentA,quantityPerBundle:2,totalQuantity:4}),expect.objectContaining({variantId:componentB,quantityPerBundle:3,totalQuantity:6}),
    ]));
    let stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,`/inventory?storeId=${merchant.storeId}`);
    expect(stock.data.find(row=>row.variantId===componentA)?.quantity).toBe(6);expect(stock.data.find(row=>row.variantId===componentB)?.quantity).toBe(6);
    const returnKey=crypto.randomUUID();
    await post(request,'/orders/'+committed.data.id+'/returns',{idempotencyKey:returnKey,registerSessionId:shift,reason:'Bundle return',method:'cash',items:[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}]},merchant,201,returnKey);
    stock=await get<{data:Array<{variantId:string;quantity:number}>}>(request,`/inventory?storeId=${merchant.storeId}`);
    expect(stock.data.find(row=>row.variantId===componentA)?.quantity).toBe(8);expect(stock.data.find(row=>row.variantId===componentB)?.quantity).toBe(9);
  });
});

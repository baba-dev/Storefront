import { expect, test } from '@playwright/test';
import { createStockedVariant, get, post, registerMerchant } from './support';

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
});

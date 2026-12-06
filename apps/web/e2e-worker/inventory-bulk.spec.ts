import {expect,test} from '@playwright/test';
import {createStockedVariant,get,post,registerMerchant} from './support';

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

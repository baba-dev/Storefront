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
    expect(created.data.lines).toEqual([expect.objectContaining({variantId,expectedQuantity:null,expectedVersion:null,discrepancyQuantity:null})]);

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
});

test('count approval cannot overwrite an intervening sale or stock adjustment',async({request})=>{
 const m=await registerMerchant(request,'Count Stale Snapshot'),v=await createStockedVariant(request,m,5);
 const count=await post<{data:{id:string}}>(request,'/inventory/counts',{storeId:m.storeId,kind:'cycle',name:'Stale count',variantIds:[v]},m);
 const path='/inventory/counts/'+count.data.id;
 const edit=await request.patch('/api/v1'+path+'/lines/'+v,{data:{countedQuantity:5},headers:{'x-csrf-token':m.csrfToken}});expect(edit.status()).toBe(200);
 await post(request,path+'/submit',{},m,200);
 await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:v,delta:-1,reason:'damaged'},m,201,crypto.randomUUID());
 const rejected=await post<{error:{code:string}}>(request,path+'/approve',{},m,409);expect(rejected.error.code).toBe('COUNT_APPROVAL_STALE');
 expect((await get<{data:{variantId:string;quantity:number}[]}>(request,'/inventory?storeId='+m.storeId)).data.find(x=>x.variantId===v)?.quantity).toBe(4);
 expect((await get<{data:{status:string}}>(request,path)).data.status).toBe('submitted');
});

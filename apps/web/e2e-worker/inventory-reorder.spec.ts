import {expect,test} from '@playwright/test';
import {createStockedVariant,get,post,registerMerchant} from './support';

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

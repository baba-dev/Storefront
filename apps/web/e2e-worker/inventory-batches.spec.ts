import {expect,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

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

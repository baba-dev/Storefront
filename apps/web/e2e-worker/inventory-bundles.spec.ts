import {test,expect} from '@playwright/test';
import {registerMerchant,post,put,get,openRegister,checkoutPayload,createStockedVariant} from './support';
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

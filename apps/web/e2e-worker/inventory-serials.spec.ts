import {expect,test} from '@playwright/test';
import {checkoutPayload,createStockedVariant,get,openRegister,post,registerMerchant} from './support';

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

test('serial IDs are bound to a signed quote and original return, not a later resale',async({request})=>{
 const m=await registerMerchant(request,'Serial Quote Return'),v=await createStockedVariant(request,m,2),shift=await openRegister(request,m);
 const reg=await post<{data:{created:{id:string}[]}}>(request,'/inventory/serials',{storeId:m.storeId,variantId:v,kind:'serial',identifiers:['SER-A','SER-B'],warrantyMonths:12},m);
 const [a,b]=reg.data.created.map(s=>s.id);
 const key=crypto.randomUUID(),lines=[{variantId:v,quantity:1,serialItemIds:[a]}];
 const q=await post<{data:{quoteToken:string;totalMinor:number}}>(request,'/checkout/quote',{registerSessionId:shift,idempotencyKey:key,lines},m,200);
 const body={registerSessionId:shift,idempotencyKey:key,lines,quoteToken:q.data.quoteToken,expectedPayableMinor:q.data.totalMinor,tender:{method:'cash',amountMinor:q.data.totalMinor}};
 await post(request,'/checkout',{...body,lines:[{...lines[0],serialItemIds:[b]}]},m,409,key);
 const sale=await post<{data:{id:string}}>(request,'/checkout',body,m,201,key);
 const order=await get<{data:{items:{id:string}[]}}>(request,'/orders/'+sale.data.id);
 const path='/orders/'+sale.data.id,items=[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true,serialItemIds:[a]}];
 const refund=await post<{data:{amountMinor:number;payouts:unknown[]}}>(request,path+'/return-quote',{items},m,200);
 const retKey=crypto.randomUUID();await post(request,path+'/returns',{idempotencyKey:retKey,method:'original',registerSessionId:shift,reason:'Serial return',items,expectedRefundMinor:refund.data.amountMinor,expectedPayouts:refund.data.payouts},m,201,retKey);
 const resaleKey=crypto.randomUUID();await post(request,'/checkout',{registerSessionId:shift,idempotencyKey:resaleKey,lines,tender:{method:'cash',amountMinor:2500}},m,201,resaleKey);
 const detail=await get<{data:{items:{serials:{id:string;status:string}[]}[]}}>(request,path);expect(detail.data.items[0]?.serials[0]).toMatchObject({id:a,status:'returned'});
});

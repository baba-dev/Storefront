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

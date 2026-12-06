import {expect,test,request as newRequest} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,checkoutPayload,post} from './support';
test('remote display shares only scoped snapshots and verified sale totals; revoke blanks viewer',async({request})=>{
 const m=await registerMerchant(request,'Display Pair'),v=await createStockedVariant(request,m,2),shift=await openRegister(request,m);
 const pair=await post<{data:{id:string;token:string}}>(request,'/display-pairs',{shiftId:shift},m,201),path='/display-pairs/'+pair.data.id;
 const guest=await newRequest.newContext({baseURL:'http://localhost:8787'});
 try{
  const read=()=>guest.post('/api/v1/display-pairs/view',{data:{token:pair.data.token}});
  expect((await (await read()).json()).data.active).toBe(false);
  await post(request,path+'/publish',{state:'cart',items:[{name:'Item',quantity:2,customerName:'PRIVATE'}],total:'INR 50.00',reference:'PRIVATE'},m,200);
  const cart=(await (await read()).json()).data;expect(cart.items).toEqual([{name:'Item',quantity:2}]);expect(JSON.stringify(cart)).not.toContain('PRIVATE');
  await post(request,path+'/publish',{state:'confirmed',orderId:crypto.randomUUID()},m,404);
  const body=checkoutPayload(shift,v),sale=await post<{data:{id:string}}>(request,'/checkout',body,m,201,body.idempotencyKey);
  await post(request,path+'/publish',{state:'confirmed',orderId:sale.data.id,total:'FAKE'},m,200);
  const confirmed=(await (await read()).json()).data;expect(confirmed.kind).toBe('confirmed');expect(confirmed.total).not.toContain('FAKE');
  await post(request,path+'/revoke',{},m,200);expect((await read()).status()).toBe(404);
 }finally{await guest.dispose();}
});

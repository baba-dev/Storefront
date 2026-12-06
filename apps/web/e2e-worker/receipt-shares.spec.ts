import {expect,test,request as newRequest} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,checkoutPayload,post} from './support';
test('private receipt capabilities are scoped, redacted, idempotent and revocable',async({request})=>{
 const m=await registerMerchant(request,'Receipt Sharing');const v=await createStockedVariant(request,m,2),shift=await openRegister(request,m);
 const body=checkoutPayload(shift,v),sale=await post<{data:{id:string}}>(request,'/checkout',body,m,201,body.idempotencyKey),path='/orders/'+sale.data.id+'/receipt-shares';
 type S={data:{id:string;token:string;expiresAt:number}};
 const shareBody={id:crypto.randomUUID(),kind:'gift'},a=await post<S>(request,path,shareBody,m,200),b=await post<S>(request,path,shareBody,m,200);
 expect(a.data).toEqual(b.data);
 const reopened=await post<S>(request,path,{id:crypto.randomUUID(),kind:'gift'},m,200);expect(reopened.data).toEqual(a.data);
 const guest=await newRequest.newContext({baseURL:'http://127.0.0.1:8787'});
 try{
  const result=await guest.post('/api/v1/receipt-shares/redeem',{data:{token:a.data.token}});expect(result.status()).toBe(200);
  const snapshot=(await result.json()).data;expect(snapshot.kind).toBe('gift');expect(snapshot.lines).toHaveLength(1);
  expect(JSON.stringify(snapshot)).not.toMatch(/Minor|customer|cashier|reference|actorId|organizationId|variantId/);
  const standard=await post<S>(request,path,{id:crypto.randomUUID(),kind:'standard'},m,200);
  const std=await guest.post('/api/v1/receipt-shares/redeem',{data:{token:standard.data.token}});expect(std.status()).toBe(200);expect((await std.json()).data.totalMinor).toBe(2500);
  await post(request,path+'/revoke',{},m,200);expect((await guest.post('/api/v1/receipt-shares/redeem',{data:{token:a.data.token}})).status()).toBe(404);
 }finally{await guest.dispose();}
});

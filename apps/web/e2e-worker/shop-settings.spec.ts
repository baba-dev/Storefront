import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {get,post,put,registerMerchant,type Merchant} from './support';
const base='http://localhost:8787';
async function staff(owner:APIRequestContext,m:Merchant,role:'manager'|'cashier'){
 const email='shop-'+crypto.randomUUID().slice(0,9)+'@storefront.test';
 const invite=await post<{data:{devInvitationToken:string}}>(owner,'/team/invitations',{email,role},m,201);
 const client=await newRequest.newContext({baseURL:base});
 const reply=await client.post('/api/v1/auth/invitations/accept',{data:{email,token:invite.data.devInvitationToken,password:'employee-ci-passphrase-2026'}});
 expect(reply.status(),await reply.text()).toBe(201);
 return {client,csrfToken:(await reply.json()).data.csrfToken as string};
}
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:false,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:100000,pickupEnabled:true,codEnabled:true,
 upiId:null,upiPayee:null,contactText:'Call us',policyText:'No returns on opened items',lowStockThreshold:3,...over});
test('shop settings: permissions, validation, upsert, audit and single enabled shop',async({request})=>{
 const m=await registerMerchant(request,'Shop Settings'),otherApi=await newRequest.newContext({baseURL:base}),other=await registerMerchant(otherApi,'Shop Other');
 const cashier=await staff(request,m,'cashier'),manager=await staff(request,m,'manager');
 try{
  const denied=await cashier.client.get('/api/v1/shop-settings');expect(denied.status()).toBe(403);
  const deniedPut=await cashier.client.put('/api/v1/shop-settings',{data:settings(m),headers:{'x-csrf-token':cashier.csrfToken}});expect(deniedPut.status()).toBe(403);
  // Defaults before any save.
  const initial=await get<{data:Record<string,unknown>}>(request,'/shop-settings');
  expect(initial.data).toMatchObject({enabled:false,storeId:m.storeId,pickupEnabled:true,codEnabled:true,upiId:null,lowStockThreshold:3,updatedAt:null});
  // Manager can save.
  const saved=await manager.client.put('/api/v1/shop-settings',{data:settings(m,{upiId:'toys@okbank',upiPayee:'Toy Shop'}),headers:{'x-csrf-token':manager.csrfToken}});
  expect(saved.status(),await saved.text()).toBe(200);
  const read=await get<{data:Record<string,unknown>}>(request,'/shop-settings');
  expect(read.data).toMatchObject({upiId:'toys@okbank',upiPayee:'Toy Shop',deliveryFeeMinor:4000,contactText:'Call us'});
  expect(typeof read.data.updatedAt).toBe('number');
  // Upsert (second save updates, does not duplicate).
  await put(request,'/shop-settings',settings(m,{deliveryFeeMinor:5000}),m,200);
  expect((await get<{data:{deliveryFeeMinor:number}}>(request,'/shop-settings')).data.deliveryFeeMinor).toBe(5000);
  // Store from another organization.
  await put(request,'/shop-settings',settings(m,{storeId:other.storeId}),m,422);
  // Invalid UPI id and unknown fields.
  await put(request,'/shop-settings',settings(m,{upiId:'not a upi'}),m,422);
  await put(request,'/shop-settings',{...settings(m),extra:1},m,422);
  // Enabling with nothing payable.
  await put(request,'/shop-settings',settings(m,{enabled:true,pickupEnabled:false,codEnabled:false,upiId:null}),m,422);
  // Enabling works with UPI only.
  await put(request,'/shop-settings',settings(m,{enabled:true,pickupEnabled:false,codEnabled:false,upiId:'toys@okbank'}),m,200);
  // A second organization cannot enable while one shop is already enabled.
  const clash=await otherApi.put('/api/v1/shop-settings',{data:settings(other,{enabled:true}),headers:{'x-csrf-token':other.csrfToken}});
  expect(clash.status()).toBe(409);expect((await clash.json()).error.code).toBe('SHOP_ALREADY_ENABLED');
  // Audit entry.
  const audit=await get<{data:{action:string;targetId:string|null}[]}>(request,'/audit-log?limit=50');
  expect(audit.data.some(a=>a.action==='shop.settings_updated'&&a.targetId===m.organizationId)).toBe(true);
 }finally{
  // Only one shop may be enabled per deployment; leave none enabled for other specs.
  await put(request,'/shop-settings',settings(m,{enabled:false}),m,200);
  await cashier.client.dispose();await manager.client.dispose();await otherApi.dispose();}
});

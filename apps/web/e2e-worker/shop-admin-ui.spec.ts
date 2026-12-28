import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {get,post,put,registerMerchant,type Merchant} from './support';
// Browser walk of the merchant shop screens against the real Worker + D1. One shop may be enabled per deployment,
// so it is switched on inside the test and always off again in `finally`.
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:0,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:'ui@okbank',upiPayee:'UI Shop',contactText:'',policyText:'',lowStockThreshold:3,...over});
// Each simulated shopper gets its own /64: the order throttle keys IPv6 clients on their /64 prefix.
const shopperIp=()=>'2001:db8:'+crypto.randomUUID().slice(0,4)+':'+crypto.randomUUID().slice(0,4)+'::1';
const base='http://localhost:8787';
async function place(shopper:APIRequestContext,variantId:string,quantity:number,name:string){
 const r=await shopper.post('/api/v1/shop/orders',{headers:{'cf-connecting-ip':shopperIp()},data:{idempotencyKey:crypto.randomUUID(),items:[{variantId,quantity}],
  fulfilment:'pickup',paymentPreference:'pickup',customer:{name,phone:'+91 98765 43210'}}});
 expect(r.status(),await r.text()).toBe(201);return (await r.json()).data as {code:string};
}
const onHand=async(api:APIRequestContext,v:string)=>
 (await get<{data:{variantId:string;quantity:number}[]}>(api,'/inventory?limit=100')).data.find(b=>b.variantId===v)?.quantity;

test('merchant confirms one online order and cancels another from the screens; cashier never sees them',async({page})=>{
 const m=await registerMerchant(page.request,'Shop Admin UI');
 const shopper=await newRequest.newContext({baseURL:base});
 try{
  const product=await post<{data:{id:string;variantId:string}}>(page.request,'/products',{name:'UI Mug',sku:'UI-'+crypto.randomUUID().slice(0,8),priceMinor:2500,currency:'INR',taxRateBps:0},m);
  await post(page.request,'/inventory/adjustments',{storeId:m.storeId,variantId:product.data.variantId,delta:10,reason:'ui fixture'},m);
  // Settings: open the shop from the screen.
  await page.goto('/settings?tab=shop');
  await page.getByRole('switch',{name:'Shop is open'}).check({force:true});
  await page.getByRole('switch',{name:'Accept UPI'}).check({force:true});
  await page.getByLabel('UPI id').fill('ui@okbank');
  await page.getByRole('button',{name:'Save shop settings'}).click();
  await expect(page.getByRole('button',{name:'Copy shop link'})).toBeVisible();
  expect((await get<{data:{enabled:boolean}}>(page.request,'/shop-settings')).data.enabled).toBe(true);

  const keep=await place(shopper,product.data.variantId,2,'Keep Buyer'),drop=await place(shopper,product.data.variantId,3,'Drop Buyer');
  expect(await onHand(page.request,product.data.variantId)).toBe(5);

  await page.goto('/');
  await expect(page.getByRole('link',{name:'Online orders, 2 new'})).toBeVisible();
  await page.getByRole('link',{name:'Online orders, 2 new'}).click();
  await expect(page.getByRole('link',{name:new RegExp('Order '+keep.code)})).toBeVisible();

  // Confirm payment: one request even on a double click, one sale.
  let confirms=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/confirm-payment'))confirms++;});
  await page.getByRole('link',{name:new RegExp('Order '+keep.code)}).click();
  await page.getByRole('button',{name:'Confirm payment'}).click();
  const dialog=page.getByRole('dialog',{name:'Confirm payment'});
  await expect(dialog.getByRole('button',{name:'Confirm payment'})).toBeDisabled();
  await dialog.getByRole('radio',{name:/UPI/}).check();
  await dialog.getByRole('button',{name:'Confirm payment'}).dblclick();
  await expect(page.getByRole('link',{name:'View the sale for this order'})).toBeVisible();
  expect(confirms).toBe(1);
  expect((await get<{data:unknown[]}>(page.request,'/orders')).data).toHaveLength(1);

  // Cancel the other one with a reason: its stock comes back, the confirmed one's does not.
  await page.goto('/online-orders');
  await page.getByRole('link',{name:new RegExp('Order '+drop.code)}).click();
  await expect(page.getByRole('button',{name:'Cancel order'})).toBeVisible();
  await page.getByRole('button',{name:'Cancel order'}).click();
  await page.getByRole('dialog').getByLabel(/Reason/).fill('Customer asked to cancel');
  await page.getByRole('dialog').getByRole('button',{name:'Cancel order'}).click();
  await expect(page.getByText('No further actions: this order is cancelled.')).toBeVisible();
  expect(await onHand(page.request,product.data.variantId)).toBe(8);

  // A cashier cannot reach the screens or the API.
  const email='cash-'+crypto.randomUUID().slice(0,8)+'@storefront.test';
  const invite=await post<{data:{devInvitationToken:string}}>(page.request,'/team/invitations',{email,role:'cashier'},m,201);
  const cashierCtx=await newRequest.newContext({baseURL:base});
  const accepted=await cashierCtx.post('/api/v1/auth/invitations/accept',{data:{email,token:invite.data.devInvitationToken,password:'employee-ci-passphrase-2026'}});
  expect(accepted.status(),await accepted.text()).toBe(201);
  const cashierPage=await page.context().browser()!.newContext({baseURL:base,storageState:await cashierCtx.storageState()});
  const cp=await cashierPage.newPage();
  await cp.goto('/pos');
  await expect(cp.getByRole('link',{name:'Point of sale'})).toBeVisible();
  await expect(cp.getByRole('link',{name:/Online orders/})).toHaveCount(0);
  await cp.goto('/online-orders');
  await expect(cp.getByText("You don't have access to this area")).toBeVisible();
  expect((await cashierCtx.get('/api/v1/shop-orders')).status()).toBe(403);
  await cashierPage.close();await cashierCtx.dispose();
 }finally{
  await put(page.request,'/shop-settings',settings(m,{enabled:false}),m);
  await shopper.dispose();
 }
});

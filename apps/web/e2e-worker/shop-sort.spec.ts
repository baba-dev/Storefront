import {expect,test} from '@playwright/test';
import {post,put,registerMerchant,type Merchant} from './support';
import type {APIRequestContext} from '@playwright/test';
// GET /shop/products?sort=: orderings, tie-breaks, hostile values and paging, against the real Worker + D1.
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:0,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:null,upiPayee:null,contactText:'',policyText:'',lowStockThreshold:3,...over});
type P={id:string;name:string;fromPriceMinor:number};
const make=async(api:APIRequestContext,m:Merchant,name:string,priceMinor:number)=>
 (await post<{data:{id:string;variantId:string}}>(api,'/products',{name,sku:'SORT-'+crypto.randomUUID().slice(0,8),priceMinor,currency:'INR',taxRateBps:0},m,201)).data;
const names=async(api:APIRequestContext,qs:string)=>{
 const r=await api.get('/api/v1/shop/products'+qs);expect(r.status(),await r.text()).toBe(200);
 const body=await r.json() as {data:P[];page:{cursor:string|null}};return {names:body.data.map(p=>p.name),cursor:body.page.cursor};
};
test('shop product sort: price asc/desc, newest, tie-breaks, hostile values and paging',async({request})=>{
 const m=await registerMerchant(request,'Shop Sort');
 try{
  // Created one second apart (created_at is in Unix seconds) so "newest" is unambiguous: Oldest, Middle, Newest.
  await make(request,m,'Oldest',5000);await new Promise(r=>setTimeout(r,1100));
  await make(request,m,'Middle',2500);await new Promise(r=>setTimeout(r,1100));
  await make(request,m,'Newest',10000);
  await make(request,m,'Newest',2500); // same instant and same price as another row: name then id decide
  await put(request,'/shop-settings',settings(m),m,200);
  // Price: cheapest variant first, equal prices ordered by name.
  expect((await names(request,'?sort=price_asc')).names).toEqual(['Middle','Newest','Oldest','Newest']);
  expect((await names(request,'?sort=price_desc')).names).toEqual(['Newest','Oldest','Middle','Newest']);
  // Newest first; the two rows created in the same second are adjacent at the top.
  const fresh=(await names(request,'?sort=new')).names;
  expect(fresh.slice(0,2)).toEqual(['Newest','Newest']);expect(fresh.slice(2)).toEqual(['Middle','Oldest']);
  // Default order is unchanged (shop_sort, then name).
  const def=(await names(request,'')).names;expect(def).toEqual(['Middle','Newest','Newest','Oldest']);
  // Unknown or hostile values fall back to the default order and never error.
  for(const bad of ['bogus','price_asc;DROP TABLE products','%27%20OR%201%3D1--','PRICE_ASC','','new%00',encodeURIComponent('a'.repeat(300))])
   expect((await names(request,'?sort='+bad)).names,'sort='+bad).toEqual(def);
  // Sort composes with search and category filters.
  expect((await names(request,'?sort=price_desc&q=new')).names).toEqual(['Newest','Newest']);
  // Paging with a sort walks the same order as one big page, without gaps or repeats.
  const walked:string[]=[];let cursor:string|null=null;
  for(let i=0;i<6;i++){
   const page=await names(request,'?sort=price_desc&limit=1'+(cursor?'&cursor='+cursor:''));
   walked.push(...page.names);cursor=page.cursor;if(!cursor)break;
  }
  expect(walked).toEqual((await names(request,'?sort=price_desc')).names);
  expect(cursor).toBeNull();
 }finally{
  await put(request,'/shop-settings',settings(m,{enabled:false}),m,200);
 }
});

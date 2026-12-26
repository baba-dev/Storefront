import {expect,test} from '@playwright/test';
import {get,post,put,registerMerchant,createStockedVariant,type Merchant} from './support';
import type {APIRequestContext} from '@playwright/test';
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:null,upiPayee:null,contactText:'Call us',policyText:'',lowStockThreshold:3,...over});
type P={id:string;name:string;description:string|null;imageUrl:string|null;fromPriceMinor:number;variants:{id:string;stock:string;sellable:boolean;priceMinor:number;taxMode:string;taxRateBps:number}[]};
async function product(api:APIRequestContext,m:Merchant,name:string,qty:number,extra:Record<string,unknown>={}){
 const sku='SHOP-'+crypto.randomUUID().slice(0,8);
 const r=await post<{data:{id:string;variantId:string}}>(api,'/products',{name,sku,priceMinor:2500,currency:'INR',taxRateBps:0,...extra},m,201);
 if(qty!==0)await post(api,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:qty,reason:'shop fixture'},m);
 return r.data;
}
const patch=async(api:APIRequestContext,m:Merchant,id:string,data:unknown,expected=200)=>{
 const r=await api.patch('/api/v1/products/'+id,{data,headers:{'x-csrf-token':m.csrfToken}});
 expect(r.status(),await r.text()).toBe(expected);return r;
};
test('public shop catalogue: gating, visibility, privacy, sellability, search and caching',async({request})=>{
 const m=await registerMerchant(request,'Shop Catalog');
 // (a) disabled until the merchant enables it.
 const off=await request.get('/api/v1/shop/config');
 expect(off.status()).toBe(404);expect((await off.json()).error.code).toBe('SHOP_DISABLED');
 try{
 const a=await product(request,m,'Wooden Train Set',10),b=await product(request,m,'Plush Bear',2),c=await product(request,m,'Sold Out Kite',0);
 await put(request,'/shop-settings',settings(m),m,200);
 const config=await request.get('/api/v1/shop/config');expect(config.status()).toBe(200);
 expect((await config.json()).data).toMatchObject({currency:'INR',deliveryFeeMinor:4000,pickupEnabled:true,codEnabled:true,upiEnabled:false,contactText:'Call us'});
 // (b) visible by default; (g) cacheable.
 const list=await request.get('/api/v1/shop/products');expect(list.status()).toBe(200);
 expect(list.headers()['cache-control']).toBe('public, max-age=60, stale-while-revalidate=300');
 const listBody=await list.json() as {data:P[];page:{cursor:string|null}};
 const names=listBody.data.map(p=>p.name);
 expect(names).toEqual(expect.arrayContaining(['Wooden Train Set','Plush Bear','Sold Out Kite']));
 const byName=(n:string)=>listBody.data.find(p=>p.name===n)!;
 expect(byName('Wooden Train Set').variants[0]).toMatchObject({stock:'in_stock',sellable:true,priceMinor:2500});
 expect(byName('Plush Bear').variants[0].stock).toBe('low');
 expect(byName('Sold Out Kite').variants[0].stock).toBe('out');
 expect(byName('Wooden Train Set').fromPriceMinor).toBe(2500);
 // Tax fields let the cart estimate totals: default products are exclusive at 0 bps; a taxed product reports its own mode and rate.
 expect(byName('Wooden Train Set').variants[0]).toMatchObject({taxMode:'exclusive',taxRateBps:0});
 const taxed=await product(request,m,'Taxed Puzzle',5,{priceMinor:10000,taxRateBps:1800,taxMode:'exclusive'});
 const taxedView=(await (await request.get('/api/v1/shop/products/'+taxed.id)).json()).data as P;
 expect(taxedView.variants[0]).toMatchObject({priceMinor:10000,taxMode:'exclusive',taxRateBps:1800});
 const incl=await product(request,m,'Inclusive Doll',5,{priceMinor:11800,taxRateBps:1800,taxMode:'inclusive'});
 expect(((await (await request.get('/api/v1/shop/products/'+incl.id)).json()).data as P).variants[0]).toMatchObject({priceMinor:11800,taxMode:'inclusive',taxRateBps:1800});
 // (d) nothing private leaks.
 const raw=JSON.stringify(listBody);
 for(const bad of ['cost','organizationId','organization_id','storeId','sku','barcode','supplier','SHOP-','"quantity"','onHand'])expect(raw).not.toContain(bad);
 expect(raw).not.toMatch(/"(stock)":\s*\d/);
 // detail endpoint, and unknown id.
 const one=await request.get('/api/v1/shop/products/'+a.id);expect(one.status()).toBe(200);
 expect(one.headers()['cache-control']).toContain('public');
 expect((await one.json()).data.name).toBe('Wooden Train Set');
 expect((await request.get('/api/v1/shop/products/'+crypto.randomUUID())).status()).toBe(404);
 // (c) hiding via PATCH, with shopDescription/shopSort.
 const patched=await (await patch(request,m,b.id,{shopVisible:false})).json();expect(patched.data.shopVisible).toBe(false);
 const after=(await (await request.get('/api/v1/shop/products')).json()).data as P[];
 expect(after.map(p=>p.name)).not.toContain('Plush Bear');
 expect((await request.get('/api/v1/shop/products/'+b.id)).status()).toBe(404);
 const admin=await get<{data:{id:string;shopVisible:boolean;shopDescription:string|null;shopSort:number|null}[]}>(request,'/products');
 expect(admin.data.find(p=>p.id===b.id)).toMatchObject({shopVisible:false,shopDescription:null,shopSort:null});
 expect(admin.data.find(p=>p.id===a.id)?.shopVisible).toBe(true);
 await patch(request,m,a.id,{shopDescription:'Chunky and safe',shopSort:1});
 await patch(request,m,c.id,{shopSort:2});
 const sorted=(await (await request.get('/api/v1/shop/products')).json()).data as P[];
 expect(sorted.map(p=>p.name).slice(0,2)).toEqual(['Wooden Train Set','Sold Out Kite']);
 expect(sorted[0].description).toBe('Chunky and safe');
 await patch(request,m,a.id,{shopSort:'x'},422);
 // POST accepts the shop fields.
 const hidden=await product(request,m,'Hidden Drum',3,{shopVisible:false,shopDescription:'Loud',shopSort:5});
 expect((await request.get('/api/v1/shop/products/'+hidden.id)).status()).toBe(404);
 // (f) search.
 const q=(await (await request.get('/api/v1/shop/products?q=train')).json()).data as P[];
 expect(q.map(p=>p.name)).toEqual(['Wooden Train Set']);
 // paging.
 const page1=await (await request.get('/api/v1/shop/products?limit=1')).json();
 expect(page1.data).toHaveLength(1);expect(page1.page.cursor).toBeTruthy();
 const page2=await (await request.get('/api/v1/shop/products?limit=1&cursor='+page1.page.cursor)).json();
 expect(page2.data[0].id).not.toBe(page1.data[0].id);
 // categories.
 const cat=await post<{data:{id:string}}>(request,'/categories',{name:'Trains'},m,201);
 await patch(request,m,a.id,{categoryId:cat.data.id});
 const cats=await (await request.get('/api/v1/shop/categories')).json();
 expect(cats.data).toEqual([{id:cat.data.id,name:'Trains'}]);
 const filtered=(await (await request.get('/api/v1/shop/products?category='+cat.data.id)).json()).data as P[];
 expect(filtered.map(p=>p.name)).toEqual(['Wooden Train Set']);
 // (e) serial-tracked and bundle variants are listed but not sellable.
 const compA=await createStockedVariant(request,m,10);
 const kit=await product(request,m,'Starter Kit',0);
 await put(request,'/catalog/variants/'+kit.variantId+'/bundle',{components:[{variantId:compA,quantity:2}]},m);
 const kitView=(await (await request.get('/api/v1/shop/products/'+kit.id)).json()).data as P;
 expect(kitView.variants[0].sellable).toBe(false);
 expect((await (await request.get('/api/v1/shop/products/'+a.id)).json()).data.variants[0].sellable).toBe(true);
 // media: unknown or unreferenced assets are 404 without auth.
 expect((await request.get('/api/v1/shop/media/'+crypto.randomUUID())).status()).toBe(404);
 // Authenticated endpoints stay no-store.
 const authed=await request.get('/api/v1/products');expect(authed.headers()['cache-control']).toBe('no-store');
 expect((await request.get('/api/v1/shop/products?q=zzz')).status()).toBe(200);
 }finally{ // Only one shop may be enabled per deployment; do not leave it on for other specs.
  await put(request,'/shop-settings',settings(m,{enabled:false}),m,200);
 }
});

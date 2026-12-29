import {expect,request as newRequest,test,type APIRequestContext} from '@playwright/test';
import {post,put,registerMerchant,type Merchant} from './support';
// What a merchant sets up (headline, featured product) reaching a signed-out shopper, who then filters, looks closer and orders. Nothing is mocked.
const base='http://localhost:8787';
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:0,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:false,
 upiId:null,upiPayee:null,heroTitle:'Made to be played with',heroTagline:'Toys chosen by hand',contactText:'',policyText:'',lowStockThreshold:3,...over});

test('a merchant sets the headline and features a product; a shopper finds, checks and orders it',async({browser})=>{
 test.setTimeout(120_000);
 const api:APIRequestContext=await newRequest.newContext({baseURL:base});
 const m=await registerMerchant(api,'Shop Experience');
 try{
  const make=async(name:string,priceMinor:number,stock:number,shopFeatured=false)=>{
   const {data}=await post<{data:{variantId:string}}>(api,'/products',{name,sku:'EX-'+crypto.randomUUID().slice(0,8),priceMinor,currency:'INR',taxRateBps:0,shopFeatured},m,201);
   if(stock)await post(api,'/inventory/adjustments',{storeId:m.storeId,variantId:data.variantId,delta:stock,reason:'shop experience fixture'},m);
  };
  await make('Kite',50000,5,true);await make('Yo-yo',10000,5);await make('Sold-out Drum',45000,0);await make('Rocking Horse',900000,5);
  await put(api,'/shop-settings',settings(m),m,200);

  const shopper=await browser.newContext({baseURL:base,serviceWorkers:'block',extraHTTPHeaders:{'cf-connecting-ip':'2001:db8:'+crypto.randomUUID().slice(0,4)+'::1'}});
  const page=await shopper.newPage();
  await page.goto('/shop');
  await expect(page.getByRole('heading',{level:1,name:'Made to be played with'})).toBeVisible();
  await expect(page.getByText('Toys chosen by hand')).toBeVisible();
  const row=page.getByRole('region',{name:'Featured'});
  await expect(row.getByRole('article')).toHaveCount(1);
  await expect(row.getByRole('link',{name:'Kite'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Best sellers'})).toHaveCount(0);

  await page.getByRole('link',{name:'Shop all products'}).click();
  const results=page.getByRole('status',{name:'Results'});
  await expect(results).toHaveText('4 products');
  await page.getByRole('textbox',{name:'Lowest price'}).fill('200');
  await page.getByRole('textbox',{name:'Highest price'}).fill('1000');
  await page.keyboard.press('Enter');
  await expect(results).toHaveText('2 products');
  await page.getByRole('checkbox',{name:/In stock only/}).check();
  await expect(results).toHaveText('1 product');

  await page.getByRole('article').filter({hasText:'Kite'}).hover();
  await page.getByRole('button',{name:'Quick view of Kite'}).click();
  const view=page.getByRole('dialog',{name:'Kite'});
  await view.getByRole('button',{name:'Add to cart'}).click();
  await expect(view.getByRole('status')).toHaveText('Added Kite to cart');
  await view.getByRole('button',{name:'Close dialog'}).click();

  await page.getByRole('link',{name:'Cart, 1 item in cart'}).click();
  await page.getByRole('link',{name:'Checkout'}).click();
  await page.getByRole('radio',{name:/pick ?up/i}).first().check();
  await page.getByLabel('Full name').fill('Asha Rao');
  await page.getByLabel('Phone number').fill('+91 98765 43210');
  await page.getByRole('button',{name:'Place order'}).click();
  await expect(page.getByRole('heading',{level:1,name:'Order received'})).toBeVisible();
  await expect(page.getByText('Kite')).toBeVisible();
  await shopper.close();
 }finally{
  try{await put(api,'/shop-settings',settings(m,{enabled:false}),m,200);}finally{await api.dispose();}
 }
});

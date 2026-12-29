import AxeBuilder from '@axe-core/playwright';
import {expect,request as newRequest,test,devices,type APIRequestContext,type Browser,type BrowserContext,type Page} from '@playwright/test';
import {get,post,put,registerMerchant,type Merchant} from './support';
// The shopper journey in a real phone-sized browser against the real Worker + D1: browse, cart, checkout with UPI, the
// "waiting for the shop" page, the merchant confirming, and the page updating by itself. Nothing is mocked.
// The merchant side (queue, confirm payment) is driven through the API here; the merchant screens are covered by shop-admin-ui.spec.ts.
// API behaviour (stock races, replays, tax) is in shop-orders.spec.ts; this file is only about what a shopper can see and do.
const base='http://localhost:8787';
const settings=(m:Merchant,over:Record<string,unknown>={})=>({
 enabled:true,storeId:m.storeId,deliveryFeeMinor:4000,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
 upiId:'flow@okbank',upiPayee:'Flow Shop',contactText:'Call 98765 43210',policyText:'',lowStockThreshold:3,...over});
// The Worker counts orders per client address (5 per 15 minutes), so each shopper context gets its own.
// Each simulated shopper gets its own /64: the order throttle keys IPv6 clients on their /64 prefix.
const shopperIp=()=>'2001:db8:'+crypto.randomUUID().slice(0,4)+':'+crypto.randomUUID().slice(0,4)+'::1';
type QueueOrder={id:string;code:string;status:string;paymentState:string};
const phone=devices['Pixel 5'];

async function shopperContext(browser:Browser,colorScheme:'light'|'dark'):Promise<BrowserContext>{
 return browser.newContext({...phone,baseURL:base,serviceWorkers:'block',colorScheme,extraHTTPHeaders:{'cf-connecting-ip':shopperIp()}});
}
// What the shopper reads on the page. "paid" must never show up before the merchant confirms.
const PAID_WORDS=/\bpaid\b|payment received|received your payment/i;
async function expectNoPaidClaim(page:Page){
 expect(await page.locator('body').innerText()).not.toMatch(PAID_WORDS);
}
async function scan(page:Page,label:string){
 // Axe samples colours mid-fade, so wait until no finite animation or transition is still running (scroll-driven ones wait for the shopper, not the clock).
 await expect.poll(()=>page.evaluate(()=>document.getAnimations().filter(a=>a.timeline===document.timeline&&a.playState==='running'&&a.effect?.getTiming().iterations!==Infinity).length),{message:'animations settled'}).toBe(0);
 const results=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
 const bad=results.violations.filter(v=>v.impact==='serious'||v.impact==='critical');
 expect(bad.map(v=>v.id+': '+v.nodes.slice(0,3).map(n=>n.target.join(' ')).join(' | ')),label).toEqual([]);
}

test.describe('shop shopper journey',()=>{
 test.describe.configure({timeout:180_000});
 let m:Merchant,api:APIRequestContext;
 let mug:{id:string;variantId:string},lamp:{id:string;variantId:string};
 test.beforeAll(async()=>{
  api=await newRequest.newContext({baseURL:base});
  m=await registerMerchant(api,'Shop Flow');
  const product=async(name:string,priceMinor:number)=>{
   const r=await post<{data:{id:string;variantId:string}}>(api,'/products',{name,sku:'FL-'+crypto.randomUUID().slice(0,8),priceMinor,currency:'INR',taxRateBps:0},m);
   await post(api,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:20,reason:'shop flow fixture'},m);
   return r.data;
  };
  mug=await product('Flow Mug',2500);lamp=await product('Flow Lamp',4000);
  // Only one shop may be enabled per deployment; afterAll switches it off again.
  await put(api,'/shop-settings',settings(m),m);
 });
 test.afterAll(async()=>{
  try{await put(api,'/shop-settings',settings(m,{enabled:false}),m);}finally{await api.dispose();}
 });

 const queue=async()=>(await get<{data:QueueOrder[]}>(api,'/shop-orders?limit=100')).data;
 const addFromList=async(page:Page,name:string)=>{
  await page.getByRole('button',{name:new RegExp('Add to cart.*'+name)}).click();
  await expect(page.getByRole('status').filter({hasText:'Added '+name+' to cart'}).first()).toBeAttached();
 };
 async function fillCheckout(page:Page){
  await page.getByLabel('Full name').fill('Asha Rao');
  await page.getByLabel('Phone number').fill('+91 98765 43210');
  await page.getByLabel('Address line 1').fill('12 MG Road');
  await page.getByLabel('City or town').fill('Pune');
  await page.getByLabel('Pincode').fill('411001');
  await page.getByRole('radio',{name:/UPI/}).check();
 }
 // From the home page to the "waiting" page; returns the order code from the URL.
 async function shopAndCheckout(page:Page){
  await page.goto('/shop');
  await expect(page.getByRole('heading',{level:1})).toBeVisible();
  await page.getByRole('link',{name:/Products|Browse|Shop all|See all/i}).first().click();
  await expect(page).toHaveURL(/\/shop\/products/);
  await addFromList(page,'Flow Mug');
  await addFromList(page,'Flow Lamp');
  await page.getByRole('link',{name:'Cart, 2 items in cart'}).click();
  await expect(page.getByRole('heading',{name:'Your cart'})).toBeVisible();
  await expect(page.getByText('2 items',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Checkout'}).click();
  await expect(page.getByRole('heading',{name:'Checkout'})).toBeVisible();
  await fillCheckout(page);
  await page.getByRole('button',{name:'Place order'}).click();
  await expect(page).toHaveURL(/\/shop\/order\/[A-Z0-9-]+/);
  return decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);
 }
 async function awaitingThenConfirmed(page:Page,code:string){
  // Waiting state: the page says so and never claims the money arrived.
  await expect(page.getByRole('heading',{level:1,name:'Order received'})).toBeVisible();
  await expect(page.getByText('Waiting for the shop to confirm your payment')).toBeVisible();
  await expect(page.getByRole('heading',{name:'Pay by UPI'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Open my UPI app'})).toHaveAttribute('href',/^upi:\/\/pay\?pa=flow@okbank&.*am=105\.00&cu=INR/);
  await expectNoPaidClaim(page);
  await expect(page.getByText(code).first()).toBeVisible();

  // The merchant sees it in the queue as unpaid, then confirms by hand.
  const found=(await queue()).find(o=>o.code===code);
  expect(found,'the order is in the merchant queue').toBeTruthy();
  expect(found!.paymentState).not.toBe('confirmed');
  const key=crypto.randomUUID();
  const confirmed=await api.post('/api/v1/shop-orders/'+found!.id+'/confirm-payment',{data:{idempotencyKey:key,method:'manual_upi',reference:'flow-'+code},headers:{'x-csrf-token':m.csrfToken,'idempotency-key':key}});
  expect(confirmed.status(),await confirmed.text()).toBe(201);
  expect((await queue()).find(o=>o.code===code)!.paymentState).toBe('confirmed');

  // The shopper's open page notices on its own poll (30 s), with no reload.
  await expect(page.getByRole('heading',{level:1,name:'Payment confirmed'})).toBeVisible({timeout:45_000});
  await expect(page.getByText(/The shop has confirmed your payment of/)).toBeVisible();
 }

 test('light: browse, add two items, pay by UPI, wait, then see the confirmation',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  try{
   const code=await shopAndCheckout(page);
   await awaitingThenConfirmed(page,code);
  }finally{await ctx.close();}
 });

 test('dark: the theme control switches the whole shop and the same journey works',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  try{
   await page.goto('/shop');
   await expect(page.locator('html')).toHaveAttribute('data-theme','light');
   await page.getByRole('button',{name:'Switch to dark theme'}).click();
   await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
   expect(await page.evaluate(()=>localStorage.getItem('storefront-theme'))).toBe('dark');
   const code=await shopAndCheckout(page);
   await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
   await awaitingThenConfirmed(page,code);
   // The choice is remembered on the next visit.
   await page.reload();
   await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  }finally{await ctx.close();}
 });

 test('keyboard only: Tab, Enter and Space take a shopper from a product to a placed order',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  const focused=()=>page.evaluate(()=>{
   const e=document.activeElement as HTMLElement|null;
   if(!e||e===document.body)return '';
   const label=(e.getAttribute('aria-label')||(e as HTMLInputElement).labels?.[0]?.textContent||e.textContent||'').trim();
   return (e.getAttribute('type')==='radio'?'radio:':e.tagName.toLowerCase()+':')+label;
  });
  // Tab forward until the focused element's description matches; returns the stops passed on the way.
  async function tabTo(target:RegExp,limit=80){
   const seen:string[]=[];
   for(let i=0;i<limit;i++){
    await page.keyboard.press('Tab');
    const now=await focused();seen.push(now);
    if(target.test(now))return seen;
   }
   throw new Error('Tab never reached '+target+'; passed '+seen.join(' > '));
  }
  try{
   await page.goto('/shop/p/'+mug.id);
   await expect(page.getByRole('heading',{level:1,name:'Flow Mug'})).toBeVisible();
   await tabTo(/^button:Add to cart/);
   await page.keyboard.press('Enter');
   await expect(page.getByText('Added Flow Mug to cart').first()).toBeAttached();
   await page.goto('/shop/p/'+lamp.id);
   await tabTo(/^button:Add to cart/);
   await page.keyboard.press('Space');
   await expect(page.getByText('Added Flow Lamp to cart').first()).toBeAttached();

   // Header cart link, then the Checkout link, by keyboard from the top of the page.
   await page.goto('/shop/cart');
   await expect(page.getByRole('heading',{name:'Your cart'})).toBeVisible();
   await tabTo(/^a:Checkout/);
   await page.keyboard.press('Enter');
   await expect(page.getByRole('heading',{name:'Checkout'})).toBeVisible();
   // The new page takes focus just after it appears; tabbing before that would start the order over.
   await expect(page.getByRole('main')).toBeFocused();

   // Form fields are reached in reading order.
   const stops:string[]=[];
   const type=async(target:RegExp,text:string)=>{stops.push(...await tabTo(target));await page.keyboard.type(text);};
   await type(/^input:Full name/,'Asha Rao');
   await type(/^input:Phone number/,'+91 98765 43210');
   await tabTo(/^input:Email/);                                  // optional, skipped
   stops.push(...await tabTo(/^radio:Delivery/));
   await type(/^input:Address line 1/,'12 MG Road');
   await tabTo(/^input:Address line 2/);                         // optional, skipped
   await type(/^input:City or town/,'Pune');
   await tabTo(/^input:State/);                                  // optional, skipped
   await type(/^input:Pincode/,'411001');
   stops.push(...await tabTo(/^radio:UPI/));
   await page.keyboard.press('Space');
   await expect(page.getByRole('radio',{name:/UPI/})).toBeChecked();
   const toButton=await tabTo(/^button:Place order/);
   expect(toButton.at(-1)).toBe('button:Place order');
   // The honeypot never takes focus.
   expect([...stops,...toButton].some(s=>/Website/.test(s))).toBe(false);
   await page.keyboard.press('Enter');
   await expect(page).toHaveURL(/\/shop\/order\/[A-Z0-9-]+/);
   await expect(page.getByRole('heading',{level:1,name:'Order received'})).toBeVisible();
   await expectNoPaidClaim(page);
   // Focus moved into the new page's content rather than being lost on the removed button.
   expect(await page.evaluate(()=>document.activeElement===document.body)).toBe(false);
  }finally{await ctx.close();}
 });

 test('a product switched off after it is in the cart is refused with a clear per-item message',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  const r=await post<{data:{id:string;variantId:string}}>(api,'/products',{name:'Flow Gone',sku:'FL-'+crypto.randomUUID().slice(0,8),priceMinor:900,currency:'INR',taxRateBps:0},m);
  await post(api,'/inventory/adjustments',{storeId:m.storeId,variantId:r.data.variantId,delta:5,reason:'shop flow fixture'},m);
  try{
   await page.goto('/shop/p/'+r.data.id);
   await page.getByRole('button',{name:'Add to cart'}).click();
   const off=await api.patch('/api/v1/products/'+r.data.id,{data:{shopVisible:false},headers:{'x-csrf-token':m.csrfToken}});
   expect(off.status(),await off.text()).toBe(200);
   const before=(await queue()).length;
   // The catalogue answers are cached for a minute, so the cart may still show it; the order itself must say why it was refused.
   await page.goto('/shop/checkout');
   await page.getByLabel('Full name').fill('Asha Rao');
   await page.getByLabel('Phone number').fill('+91 98765 43210');
   await page.getByRole('radio',{name:'Store pickup'}).check();
   await page.getByRole('radio',{name:/^Pay at pickup/}).check();
   await page.getByRole('button',{name:'Place order'}).click();
   await expect(page.getByText('Some items are no longer available')).toBeVisible();
   await expect(page.getByText('This item is no longer available. Remove it to continue.')).toBeVisible();
   await expect(page).toHaveURL(/\/shop\/checkout/);
   expect((await queue()).length,'no order was created').toBe(before);
  }finally{await ctx.close();}
 });

 test('prices and totals planted in the browser storage are ignored: the order shows the server total',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  try{
   await page.addInitScript(([variantId,productId])=>localStorage.setItem('shop-cart-v1',JSON.stringify([{variantId,productId,quantity:2,priceMinor:1,totalMinor:1,unitPrice:1}])),[mug.variantId,mug.id]);
   await page.goto('/shop/cart');
   await page.getByRole('link',{name:'Checkout'}).click();
   await page.getByLabel('Full name').fill('Asha Rao');
   await page.getByLabel('Phone number').fill('+91 98765 43210');
   await page.getByRole('radio',{name:'Store pickup'}).check();
   await page.getByRole('radio',{name:/^Pay at pickup/}).check();
   await page.getByRole('button',{name:'Place order'}).click();
   await expect(page).toHaveURL(/\/shop\/order\//);
   const code=decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);
   const placed=(await get<{data:(QueueOrder&{totalMinor:number})[]}>(api,'/shop-orders?limit=100')).data.find(o=>o.code===code);
   expect(placed!.totalMinor).toBe(5000); // 2 x 25.00, no delivery for pickup
  }finally{await ctx.close();}
 });

 test('a product page does not jump when it finishes loading (no layout shift)',async({browser})=>{
  const ctx=await shopperContext(browser,'light'),page=await ctx.newPage();
  try{
   await page.addInitScript(()=>{
    (window as unknown as {__cls:number}).__cls=0;
    new PerformanceObserver(list=>{for(const e of list.getEntries()){const s=e as PerformanceEntry&{value:number;hadRecentInput:boolean};
     if(!s.hadRecentInput)(window as unknown as {__cls:number}).__cls+=s.value;}}).observe({type:'layout-shift',buffered:true});
   });
   // A slow connection shows the loading state for a while; the footer must not be pushed down when the product arrives.
   await page.route('**/api/v1/shop/products/*',async route=>{await new Promise(r=>setTimeout(r,1200));await route.continue();});
   await page.goto('/shop/p/'+mug.id);
   await expect(page.getByRole('heading',{level:1,name:'Flow Mug'})).toBeVisible();
   await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
   await page.waitForLoadState('networkidle');
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const cls=await page.evaluate(()=>(window as unknown as {__cls:number}).__cls);
   expect(cls).toBeLessThan(0.02);
  }finally{await ctx.close();}
 });

 for(const scheme of ['light','dark'] as const)
  test('accessibility (axe, serious and critical): home, product, cart and checkout in '+scheme,async({browser})=>{
   const ctx=await shopperContext(browser,scheme),page=await ctx.newPage();
   try{
    await page.addInitScript(t=>localStorage.setItem('storefront-theme',t),scheme);
    await page.goto('/shop');
    await expect(page.locator('html')).toHaveAttribute('data-theme',scheme);
    await expect(page.getByRole('heading',{level:1})).toBeVisible();
    await scan(page,'home '+scheme);
    await page.goto('/shop/p/'+mug.id);
    await expect(page.getByRole('heading',{level:1,name:'Flow Mug'})).toBeVisible();
    await scan(page,'product '+scheme);
    await page.getByRole('button',{name:'Add to cart'}).click();
    await page.goto('/shop/cart');
    await expect(page.getByRole('heading',{name:'Your cart'})).toBeVisible();
    await expect(page.getByText('Flow Mug').first()).toBeVisible();
    await scan(page,'cart '+scheme);
    await page.getByRole('link',{name:'Checkout'}).click();
    await expect(page.getByRole('heading',{name:'Checkout'})).toBeVisible();
    await scan(page,'checkout '+scheme);
   }finally{await ctx.close();}
  });
});

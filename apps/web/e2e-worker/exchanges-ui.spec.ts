import {expect,test} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,checkoutPayload,post,get} from './support';
test('prepared exchange survives reload; lost committed response replays one immutable exchange',async({page})=>{
 const m=await registerMerchant(page.request,'Exchange Browser Recovery'),orig=await createStockedVariant(page.request,m,1);
 const replacement=await post<{data:{variantId:string}}>(page.request,'/products',{name:'Replacement Shirt',sku:'REPL-'+crypto.randomUUID().slice(0,8),priceMinor:2500,currency:'INR',taxRateBps:0},m);
 await post(page.request,'/inventory/adjustments',{storeId:m.storeId,variantId:replacement.data.variantId,delta:1,reason:'Exchange test stock'},m);
 const shift=await openRegister(page.request,m,0),sold=checkoutPayload(shift,orig),sale=await post<{data:{id:string}}>(page.request,'/checkout',sold,m,201,sold.idempotencyKey);
 await page.goto('/pos');await expect(page.getByRole('button',{name:/Replacement Shirt/})).toBeVisible();
 await page.goto('/orders/'+sale.data.id);await page.getByRole('button',{name:'Exchange items',exact:true}).click();
 await page.getByLabel(/Return quantity/).fill('1');
 await page.getByLabel('Search replacement products').fill('Replacement Shirt');
 await page.getByRole('dialog').getByRole('button',{name:'Add',exact:true}).click();
 await page.getByRole('button',{name:'Verify exchange amounts'}).click();
 await page.getByRole('button',{name:'Save settlement intent'}).click();
 await expect(page.getByText('Settlement intent saved',{exact:true})).toBeVisible();
 await page.reload();await page.getByRole('button',{name:'Recover exchange',exact:true}).click();
 await expect(page.getByRole('button',{name:'Confirm settlement and record exchange'})).toBeDisabled();
 const refs:string[]=[];let aborted=false;
 await page.route('**/api/v1/orders/*/exchanges',async route=>{
  if(route.request().method()!=='POST'){await route.continue();return;}
  refs.push(route.request().headers()['idempotency-key']??'');
  if(!aborted){aborted=true;const committed=await route.fetch();expect(committed.status()).toBe(201);await route.abort('failed');}
  else await route.continue();
 });
 await page.getByRole('checkbox',{name:/I verified the exact net cash/}).check();
 await page.getByRole('button',{name:'Confirm settlement and record exchange'}).click();
 await expect(page.getByText('Saved confirmation — do not settle again',{exact:true})).toBeVisible();
 await expect.poll(()=>refs.length).toBe(1);
 await expect.poll(async()=>(await get<{data:{orderCount:number}}>(page.request,'/reports/summary')).data.orderCount).toBe(2);
 await page.reload();await page.getByRole('button',{name:'Recover exchange',exact:true}).click();
 await page.getByRole('button',{name:'Retry exact exchange'}).click();
 await expect(page.getByText('Exchange recorded atomically',{exact:true})).toBeVisible();
 expect(refs).toHaveLength(2);expect(new Set(refs).size).toBe(1);expect(refs[0]).toBeTruthy();
 const summary=await get<{data:{orderCount:number;refundedMinor:number}}>(page.request,'/reports/summary');
 expect(summary.data).toMatchObject({orderCount:2,refundedMinor:2500});
 expect((await get<{data:unknown[]}>(page.request,'/orders/'+sale.data.id+'/exchanges')).data).toHaveLength(1);
});

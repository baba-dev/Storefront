import {expect,test} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,checkoutPayload,post} from './support';
test('WhatsApp/SMS receipt hand-off needs consent and a country code, and never claims delivery',async({page})=>{
 const m=await registerMerchant(page.request,'Receipt Messaging'),variant=await createStockedVariant(page.request,m,1);
 const shift=await openRegister(page.request,m,0),body=checkoutPayload(shift,variant),sale=await post<{data:{id:string}}>(page.request,'/checkout',body,m,201,body.idempotencyKey);
 // The app only hands a URL to the cashier's messaging app; record it instead of leaving the page.
 await page.addInitScript(()=>{(window as unknown as {__opened:string[][]}).__opened=[];window.open=((url?:string|URL,target?:string)=>{(window as unknown as {__opened:string[][]}).__opened.push([String(url),String(target)]);return null;}) as typeof window.open;});
 const leaked:string[]=[];page.on('request',r=>{if(`${r.url()} ${r.postData()??''}`.includes('9876543210'))leaked.push(r.method()+' '+r.url());});
 await page.goto('/orders/'+sale.data.id);
 await page.getByRole('button',{name:'Receipt',exact:true}).click();
 await page.getByRole('button',{name:/Digital receipt link/}).click();
 await page.getByRole('button',{name:'Get private receipt link'}).click();
 const link=await page.getByLabel('Receipt link').inputValue();
 expect(link).toMatch(/\/shared-receipt#[a-f0-9]{64}$/);
 const phone=page.getByLabel('Customer phone (with country code)'),wa=page.getByRole('button',{name:'Send via WhatsApp'}),sms=page.getByRole('button',{name:'Send via SMS'}),consent=page.getByRole('checkbox',{name:/requested this receipt on this number/});
 await expect(wa).toBeDisabled();await expect(sms).toBeDisabled();
 // National-format number: we never guess a country code.
 await phone.fill('98765 43210');await consent.check();
 await expect(page.getByText(/Include the country code/)).toBeVisible();
 await expect(wa).toBeDisabled();await expect(sms).toBeDisabled();
 // Valid international number but no consent (editing the number clears consent).
 await phone.fill('+91 98765 43210');
 await expect(consent).not.toBeChecked();await expect(wa).toBeDisabled();
 await consent.check();await expect(wa).toBeEnabled();await expect(sms).toBeEnabled();
 await wa.click();
 await expect(page.getByText(/WhatsApp opened with the message ready.*delivery is not confirmed/)).toBeVisible();
 await sms.click();
 const opened=await page.evaluate(()=>(window as unknown as {__opened:string[][]}).__opened);
 expect(opened).toHaveLength(2);
 const [waUrl,waTarget]=opened[0]!,[smsUrl,smsTarget]=opened[1]!;
 expect(waUrl.startsWith('https://wa.me/919876543210?text=')).toBe(true);expect(waTarget).toBe('_blank');
 expect(decodeURIComponent(waUrl.split('text=')[1]!)).toContain(link);
 expect(smsUrl.startsWith('sms:+919876543210?&body=')).toBe(true);expect(smsTarget).toBe('_self');
 expect(decodeURIComponent(smsUrl.split('body=')[1]!)).toContain(link);
 // The link the customer gets really redeems to a redacted receipt.
 const redeemed=await page.request.post('/api/v1/receipt-shares/redeem',{data:{token:link.split('#')[1]}});
 expect(redeemed.status()).toBe(200);
 // The phone number stays in the cashier's messaging app; no request to our API carries it.
 expect(leaked).toEqual([]);
 // The phone number is never sent to our API.
});

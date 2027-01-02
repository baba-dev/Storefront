import {currencyMinorDigits} from '@storefront/domain';
import type {ApiContext} from './types';
import {mailConfigured,sendNoticeEmailInBackground} from './email';
import {shopOrderToken} from './security';
// Plain-text order notices to a shopper who gave an email. Wording never says "paid" before the merchant confirmed payment.
const oneLine=(v:string)=>v.replace(/[\r\n]+/g,' ').trim();
/** Integer minor units to a display amount without floating point, e.g. 12550 INR -> "INR 125.50". */
export function formatMinor(minor:number,currency:string):string{
 let digits=2;
 try{digits=currencyMinorDigits(currency);}catch{ /* unknown currency: show two places */ }
 const s=String(minor).padStart(digits+1,'0');
 return currency+' '+(digits?s.slice(0,-digits)+'.'+s.slice(-digits):s);
}
/** `APP_BASE_URL/shop/order/<code>#<token>`; the token stays in the fragment so servers and proxies never see it. */
export async function statusLink(c:ApiContext,code:string,orderId:string):Promise<string|null>{
 const base=c.env.APP_BASE_URL;
 if(!base)return null;
 const url=new URL('/shop/order/'+encodeURIComponent(code),base);
 url.hash=await shopOrderToken(c,orderId);
 return url.href;
}
export type PlacedNotice={orderId:string;code:string;email:string;currency:string;fulfilment:'delivery'|'pickup';paymentPreference:'upi'|'cod'|'pickup';
 items:readonly {name:string;quantity:number}[];deliveryFeeMinor:number;totalMinor:number;upiUri:string|null;upiId:string|null};
const HOW:Record<PlacedNotice['paymentPreference'],string>={upi:'You chose to pay by UPI.',cod:'You chose to pay cash on delivery.',pickup:'You chose to pay when you pick the order up.'};
/** Order placed. Never throws: a notice must not fail an order that is already saved. */
export async function noticeOrderPlaced(c:ApiContext,o:PlacedNotice):Promise<void>{
 try{
  if(!o.email||!mailConfigured(c.env))return;
  const link=await statusLink(c,o.code,o.orderId);
  const lines=['We have received your order '+o.code+'.','',...o.items.map(i=>'- '+oneLine(i.name)+' x '+i.quantity),''];
  if(o.deliveryFeeMinor>0)lines.push('Delivery: '+formatMinor(o.deliveryFeeMinor,o.currency));
  lines.push('Total: '+formatMinor(o.totalMinor,o.currency),'Fulfilment: '+(o.fulfilment==='delivery'?'delivery':'pickup from the shop'),'',HOW[o.paymentPreference]);
  if(o.paymentPreference==='upi'&&(o.upiUri||o.upiId))lines.push(o.upiUri?'UPI payment link: '+o.upiUri:'UPI id: '+o.upiId);
  lines.push('The shop confirms your payment by hand after the order is placed. You will get another email when it does.');
  if(link)lines.push('','Track your order: '+link);
  sendNoticeEmailInBackground(c,o.email,'Order '+o.code+' received',lines.join('\n')+'\n');
 }catch{console.warn('shop_notice_failed kind=placed');}
}
export type StatusNotice={orderId:string;code:string;email:string|null};
const COPY={
 payment:['Payment confirmed for order ','The shop has confirmed your payment. Thank you.'],
 shipped:['Order ',' is on its way','Your order has been shipped.'],
 ready:['Order ',' is ready for pickup','Your order is ready for pickup.'],
 cancelled:['Order ',' was cancelled','Your order has been cancelled.']} as const;
/** Merchant-driven updates: payment confirmed, shipped, ready, cancelled. Never throws. */
export async function noticeOrderUpdate(c:ApiContext,o:StatusNotice,kind:'payment'|'shipped'|'ready'|'cancelled'):Promise<void>{
 try{
  if(!o.email||!mailConfigured(c.env))return;
  const link=await statusLink(c,o.code,o.orderId),copy=COPY[kind];
  const subject=kind==='payment'?copy[0]+o.code:copy[0]+o.code+copy[1],body=kind==='payment'?copy[1]:copy[2];
  sendNoticeEmailInBackground(c,o.email,subject,'Order '+o.code+'\n\n'+body+(link?'\n\nOrder status: '+link:'')+'\n');
 }catch{console.warn('shop_notice_failed kind='+kind);}
}

/** Pure WooCommerce ID, price, and desired-order effect validation. */
export type RemoteVariation = {
 id:number; sku?:string; description?:string; price?:string; regular_price?:string;
 status?:string; manage_stock?:boolean|'parent'; attributes?:Array<{id?:number;name?:string;option?:string}>;
};
export type RemoteProduct = {
 id:number;type:string;name:string;sku?:string;price?:string;status?:string;
 manage_stock?:boolean;variations?:number[];date_modified_gmt?:string;
};
export type RemoteOrderLine = {
 id:number;product_id:number;variation_id?:number;quantity:number;
 refunded_quantity?:number;
};
export type RemoteOrder = {
 id:number;status:string;currency:string;total:string;
 line_items?:RemoteOrderLine[];refunds?:Array<{id:number;line_items?:Array<{id:number;quantity:number}>}>;
 date_created_gmt?:string;date_modified_gmt?:string;
};
export function integerId(id:unknown):id is number {
 return typeof id==='number' && Number.isSafeInteger(id)&&id>0;
}
export function decimalMinor(value:unknown,scale:number):number|null{
 if(typeof value!=='string'||!Number.isInteger(scale)||scale<0||scale>3)return null;
 const re=scale===0?/^\d+$/:new RegExp('^\\d+(?:\\.\\d{1,'+scale+'})?$');
 if(!re.test(value))return null;
 const [whole='0',decimal='']=value.split('.');
 const val=BigInt(whole)*10n**BigInt(scale)+BigInt((decimal.padEnd(scale,'0'))||'0');
 return val<=BigInt(Number.MAX_SAFE_INTEGER)?Number(val):null;
}
export function variationKey(product:number,variation:number):string{
 if(!integerId(product)||!Number.isSafeInteger(variation)||variation<0)throw Error('INVALID_REMOTE_ID');
 return product+':'+variation;
}
export function normalizeAttributes(attrs:RemoteVariation['attributes']):string{
 const entries=(attrs||[]).filter(x=>typeof x.name==='string'&&typeof x.option==='string')
  .map(x=>[x.name!.trim().toLowerCase(),x.option!.trim()] as const).sort((a,b)=>a[0].localeCompare(b[0]));
 return JSON.stringify(Object.fromEntries(entries));
}
export function desiredAppliedQuantity(status:string,ordered:number,refunded:number):number{
 if(!Number.isSafeInteger(ordered)||ordered<0||!Number.isSafeInteger(refunded)||refunded<0||refunded>ordered)throw Error('INVALID_ORDER_QUANTITY');
 if(!['processing','completed'].includes(status))return 0;
 return ordered-refunded;
}
export function retryDelaySeconds(attempt:number,jitter=0):number{
 const stages=[30,120,600,1800,7200,21600,86400];
 const base=stages[Math.min(Math.max(0,Math.trunc(attempt)),stages.length-1)]!;
 return Math.max(15,Math.min(86400,Math.round(base*(1+Math.max(-.15,Math.min(.15,jitter))))));
}
export function makeWooPath(kind:'products'|'variations'|'orders'|'refunds',id?:number,variation?:number,page?:number):string{
 const root='/wp-json/wc/v3/';
 if(kind==='products')return root+'products'+(id===undefined?('?per_page=25&page='+safePage(page)):('/'+safeId(id)));
 if(kind==='variations')return root+'products/'+safeId(id)+'/variations'+(variation===undefined?('?per_page=25&page='+safePage(page)):('/'+safeId(variation)));
 if(kind==='refunds')return root+'orders/'+safeId(id)+'/refunds'+(variation===undefined?('?per_page=25&page='+safePage(page)):('/'+safeId(variation)));
 return root+'orders'+(id===undefined?('?per_page=25&page='+safePage(page)):('/'+safeId(id)));
}
function safeId(n:unknown):string{if(!integerId(n))throw Error('INVALID_REMOTE_ID');return String(n);}
function safePage(n?:number):number{if(n===undefined)return 1;if(!Number.isInteger(n)||n<1||n>10000)throw Error('INVALID_PAGE');return n;}

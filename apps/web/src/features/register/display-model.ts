export type DisplaySnapshot={v:1;kind:'snapshot';demo:boolean;active:boolean;items:{name:string;quantity:number}[];total:string};
export type DisplayConfirmed={v:1;kind:'confirmed';demo:boolean;total:string};
export type DisplayMessage=DisplaySnapshot|DisplayConfirmed|{v:1;kind:'end'};
const tokenPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function displayChannel(token:string){return tokenPattern.test(token)?'storefront-display-v1:'+token:null;}
export function displaySnapshot(active:boolean,lines:readonly {name:string;quantity:number}[],total:string,demo:boolean):DisplaySnapshot{
 return {v:1,kind:'snapshot',demo,active,items:active?lines.slice(0,50).map(l=>({name:l.name.slice(0,180),quantity:l.quantity})):[],total:active?total.slice(0,80):''};
}
export function parseDisplayMessage(value:unknown):DisplayMessage|null{
 if(!value||typeof value!=='object')return null;
 const m=value as Partial<DisplaySnapshot>&{kind?:string};
 if(m.v!==1)return null;
 if((value as {kind?:string}).kind==='confirmed')return typeof m.demo==='boolean'&&typeof m.total==='string'&&m.total.length<=80?{v:1,kind:'confirmed',demo:m.demo,total:m.total}:null;
 if((value as {kind?:string}).kind==='end')return {v:1,kind:'end'};
 if(m.kind!=='snapshot'||typeof m.demo!=='boolean'||typeof m.active!=='boolean'||typeof m.total!=='string'||m.total.length>80||!Array.isArray(m.items)||m.items.length>50)return null;
 if(m.items.some(l=>!l||typeof l.name!=='string'||l.name.length>180||!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>100000))return null;
 return displaySnapshot(m.active,m.items,m.total,m.demo);
}

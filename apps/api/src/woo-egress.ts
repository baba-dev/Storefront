import type { Bindings } from './types';
import { fail } from './types';
import { makeWooPath } from './woo-model';
import { fixtureRemote } from './woo-fixture';

/** No direct merchant-origin fetches. All calls go through pinning egress. */
export function approvedWooOrigin(input:string):string{
 let url:URL;
 try{url=new URL(input);}catch{fail('INVALID_SITE_URL','WooCommerce requires a public HTTPS origin.',422);}
 const host=url!.hostname.toLowerCase().replace(/\.$/,'');
 if(url!.protocol!=='https:'||url!.port&&url!.port!=='443'||url!.username||url!.password||
  url!.pathname!=='/'||url!.search||url!.hash||host!==url!.hostname.toLowerCase()||
  host.length>253||!/^[a-z0-9.-]+$/.test(host)||host.includes('..')||
  !host.includes('.')||host.startsWith('-')||host.endsWith('-')||
  /\.(local|localhost|lan|home|internal|test|example|invalid|onion|arpa)$/.test(host)||
  /^\d+\.\d+\.\d+\.\d+$/.test(host)||host==='localhost'||host==='metadata.google.internal')
  fail('INVALID_SITE_URL','Only canonical public HTTPS hostnames are accepted.',422);
 return 'https://'+host;
}
const encode=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
export type WooCredentials={consumerKey:string;consumerSecret:string};
export type WooRequest={kind:'products'|'variations'|'orders'|'refunds';id?:number;variation?:number;page?:number;method?:'GET'|'PUT';payload?:unknown};
export async function wooRequest(env:Bindings,origin:string,credentials:WooCredentials,input:WooRequest):Promise<Response>{
 const gateway=env.WOO_EGRESS_GATEWAY_URL,secret=env.WOO_EGRESS_GATEWAY_SECRET;
 if(!gateway||!secret||secret.length<32)fail('WOO_EGRESS_UNAVAILABLE','Verified public egress gateway is not configured.',503);
 let target:URL;
 try{target=new URL(gateway);}catch{fail('WOO_EGRESS_UNAVAILABLE','Egress gateway URL is invalid.',503);}
 const disposableMock=env.APP_ENV==='development'&&env.WOO_EGRESS_TEST_MODE==='true'
  &&target!.href==='http://127.0.0.1:8788/woo';
 if((target!.protocol!=='https:'&&!disposableMock)||target!.username||target!.password||
  target!.search||target!.hash)
  fail('WOO_EGRESS_UNAVAILABLE','Egress gateway must use HTTPS except for isolated local CI.',503);
 // Developers can run a signed local mock through an operator-only test flag.
 const route=makeWooPath(input.kind,input.id,input.variation,input.page);
 const request={origin:approvedWooOrigin(origin),route,method:input.method??'GET',
  credential:credentials,payload:input.payload??null};
 // Strictly isolated CI simulation. Real deployments ALWAYS use signed pinned egress.
 if(disposableMock)return fixtureRemote(env,request);
 const timestamp=Math.floor(Date.now()/1000).toString();
 const body=JSON.stringify(request);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret!),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=encode(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(timestamp+'.'+body))));
 let response:Response;
 try{response=await fetch(target!.origin+target!.pathname,{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
  headers:{'content-type':'application/json','x-sf-timestamp':timestamp,'x-sf-signature':signature},
  body
 });}catch{fail('WOO_EGRESS_UNAVAILABLE','Verified egress gateway could not be reached.',503);}
 if(!response!.ok)fail('WOO_EGRESS_REJECTED','Verified egress gateway rejected the request.',503);
 let output:{status:number;body:string;headers?:Record<string,string>};
 try{output=await response!.json() as typeof output;}catch{fail('WOO_EGRESS_INVALID','Gateway returned an invalid envelope.',503);}
 if(!Number.isInteger(output!.status)||output!.status<200||output!.status>599||typeof output!.body!=='string'||output!.body.length>2000000)
  fail('WOO_EGRESS_INVALID','Gateway response exceeded allowed limits.',503);
 const headers=new Headers();
 for(const name of ['content-type','x-wp-totalpages','retry-after'])
  if(output!.headers?.[name])headers.set(name,output!.headers[name]!);
 return new Response(output!.body,{status:output!.status,headers});
}

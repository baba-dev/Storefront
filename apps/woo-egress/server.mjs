/**
 * Outbound-only WooCommerce egress gateway.
 * Start behind a managed HTTPS tunnel/reverse proxy; this process listens on
 * 127.0.0.1 only and performs DNS pinning *inside the socket lookup callback*.
 * Never expose its local HTTP listener to the public Internet.
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
const limit=1024*1024; // max Woo response byte size
// DNS-pinned TLS must not connect to globally formatted but non-public IPv6
// transition, documentation or special-purpose ranges. BlockList compares
// canonical binary prefixes, including compressed IPv6 representations.
const deniedIPv6=new net.BlockList();
for(const [subnet,bits] of [
 ['2001::',23],       // special-purpose 2001:0000–2001:01ff
 ['2001:db8::',32],   // RFC 3849 documentation
 ['2002::',16],       // 6to4 transition can encode private IPv4
 ['3fff::',20]        // RFC 9637 documentation
])deniedIPv6.addSubnet(subnet,bits,'ipv6');
export function publicAddress(ip){
 const family=net.isIP(ip);
 if(family===4){
  const a=ip.split('.').map(Number);
  if(a.length!==4||a.some(x=>x<0||x>255))return false;
  const [x,y,z]=a;
  if(x===0||x===10||x===127||x>=224||x===169&&y===254||x===172&&y>=16&&y<=31||
   x===192&&(y===168||y===0||y===88&&z===99||y===0&&z===2)||
   x===100&&y>=64&&y<=127||x===198&&(y===18||y===19||y===51&&z===100)||
   x===203&&y===0&&z===113||x===192&&y===0&&z===2)return false;
  return true;
 }
 if(family===6){
  const lower=ip.toLowerCase();
  if(lower.startsWith('::ffff:')||lower.includes('.')||lower.includes('%')||
   deniedIPv6.check(lower,'ipv6'))return false;
  // Allow only publicly routed global unicast; exclude documentation and special allocations.
  if(!/^[23][0-9a-f]{0,3}:/.test(lower))return false;
  if(lower.startsWith('2001:db8:')||lower.startsWith('2001:db8::')||
   lower.startsWith('2001:0:')||lower.startsWith('2001:10:'))return false;
  return true;
 }
 return false;
}
export function wooOrigin(value){
 const url=new URL(value),host=url.hostname.toLowerCase();
 if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||
  url.pathname!=='/'||url.search||url.hash||host.endsWith('.')||
  !/^[a-z0-9.-]+$/.test(host)||host.length>253||!host.includes('.')||host.includes('..')||
  /\.(local|lan|home|localhost|internal|test|example|invalid|onion|arpa)$/.test(host)||
  host==='localhost'||net.isIP(host))throw Error('UNSAFE_ORIGIN');
 return url.origin;
}
export function validRoute(route,method){
 if(typeof route!=='string'||route.length>160||!['GET','PUT'].includes(method))return false;
 const u=new URL(route,'https://woo.invalid');
 if(u.origin!=='https://woo.invalid'||u.hash||u.username||u.password)return false;
 if(!/^\/wp-json\/wc\/v3\/(?:products(?:\/\d+(?:\/variations(?:\/\d+)?)?)?|orders(?:\/\d+(?:\/refunds(?:\/\d+)?)?)?)$/.test(u.pathname))return false;
 if(u.search){
  const names=[...u.searchParams.keys()].sort().join(',');
  if(names!=='page,per_page'||u.searchParams.get('per_page')!=='25'||
   !/^[1-9]\d{0,3}$/.test(u.searchParams.get('page')||''))return false;
 }
 return method==='GET'||!u.search;
}
export async function pinnedLookup(hostname){
 const addresses=await dns.lookup(hostname,{all:true,verbatim:true});
 if(!addresses.length||addresses.length>32||addresses.some(a=>!publicAddress(a.address)))
  throw Error('UNSAFE_DNS_RESULT');
 return addresses[0]; // The exact screened peer IP is passed to TLS, not re-resolved.
}
export async function transport(input,resolveHost=pinnedLookup){
 const origin=wooOrigin(input.origin);
 if(!validRoute(input.route,input.method))throw Error('INVALID_API_PATH');
 const originUrl=new URL(origin);
 const pinned=await resolveHost(originUrl.hostname);
 if(!publicAddress(pinned.address))throw Error('UNSAFE_DNS_RESULT');
 if(!input.credential||typeof input.credential.consumerKey!=='string'||typeof input.credential.consumerSecret!=='string')
  throw Error('MISSING_CREDENTIALS');
 const url=new URL(input.route,origin);
 const payload=input.payload===null||input.payload===undefined?undefined:JSON.stringify(input.payload);
 if(payload&&payload.length>16_384)throw Error('PAYLOAD_TOO_LARGE');
 const auth=Buffer.from(input.credential.consumerKey+':'+input.credential.consumerSecret).toString('base64');
 return new Promise((resolve,reject)=>{
  const req=https.request(url,{
   method:input.method,
   agent:false,
   lookup:(hostname,_options,callback)=>{
    if(hostname!==originUrl.hostname)return callback(Error('ORIGIN_CHANGED'));
    callback(null,pinned.address,pinned.family);
   },
   servername:originUrl.hostname,timeout:12000,
   headers:{authorization:'Basic '+auth,accept:'application/json',
    ...(payload?{'content-type':'application/json','content-length':Buffer.byteLength(payload)}:{})}
  },res=>{
   // Redirects are never followed. Credential-bearing requests cannot escape the approved origin.
   const pieces=[];let bytes=0;
   res.on('data',chunk=>{bytes+=chunk.length;if(bytes>limit){req.destroy(Error('OVERSIZE_WOO_RESPONSE'));return;}pieces.push(chunk);});
   res.on('end',()=>resolve({status:res.statusCode||502,body:Buffer.concat(pieces).toString('utf8'),
    headers:{'content-type':String(res.headers['content-type']||''),'x-wp-totalpages':String(res.headers['x-wp-totalpages']||''),
     'retry-after':String(res.headers['retry-after']||'')}}));
  });
  req.on('error',reject);
  req.on('timeout',()=>req.destroy(Error('REMOTE_TIMEOUT')));
  if(payload)req.write(payload);
  req.end();
 });
}
function authenticated(raw,ts,signature,secret){
 if(!/^\d{10}$/.test(ts)||Math.abs(Date.now()/1000-Number(ts))>60||
  !/^[A-Za-z0-9+/]{43}=$/.test(signature))return false;
 const expected=crypto.createHmac('sha256',secret).update(ts+'.'+raw).digest('base64');
 return crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(signature));
}
export function createApp(secret){
 if(!secret||secret.length<32)throw Error('Gateway secret must be >=32 characters');
 return http.createServer(async(req,res)=>{
  const reply=(status,data)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
   res.end(JSON.stringify(data));};
  if(req.method!=='POST'||req.url!=='/woo')return reply(404,{error:'NOT_FOUND'});
  let raw='';req.on('data',part=>{raw+=part;if(raw.length>16384)req.destroy();});
  req.on('end',async()=>{
   if(!authenticated(raw,String(req.headers['x-sf-timestamp']||''),String(req.headers['x-sf-signature']||''),secret))
    return reply(401,{error:'UNAUTHORIZED'});
   try{
    const input=JSON.parse(raw);
    const result=await transport(input);
    reply(200,result);
   }catch(err){reply(503,{error:'EGRESS_REJECTED'});}
  });
 });
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 const server=createApp(process.env.WOO_EGRESS_GATEWAY_SECRET);
 server.listen(Number(process.env.PORT||8788),'127.0.0.1');
}

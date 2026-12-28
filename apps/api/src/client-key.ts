/**
 * The identity a client is rate limited by. A single IPv6 subscriber is given at least a /64, so the full address would let one
 * client rotate through 2^64 keys: IPv6 is keyed on its /64 prefix. An IPv4-mapped address (::ffff:a.b.c.d) is keyed as that
 * IPv4 address. IPv4 addresses, 'unknown' and anything that is not a well-formed IPv6 address are returned unchanged.
 */
export function throttleAddress(ip:string):string{
 const text=ip.trim().toLowerCase().split('%')[0]!;
 if(!text.includes(':'))return ip;
 const groups=parseIpv6(text);
 if(!groups)return ip;
 if(groups.slice(0,5).every(g=>g===0)&&groups[5]===0xffff)
  return [groups[6]!>>8,groups[6]!&255,groups[7]!>>8,groups[7]!&255].join('.');
 return groups.slice(0,4).map(g=>g.toString(16)).join(':')+'::/64';
}
function parseIpv6(text:string):number[]|null{
 const halves=text.split('::');
 if(halves.length>2)return null;
 const side=(part:string):number[]|null=>{
  if(part==='')return [];
  const out:number[]=[],items=part.split(':');
  for(const [i,item] of items.entries()){
   if(i===items.length-1&&item.includes('.')){
    const quad=item.split('.');
    if(quad.length!==4||!quad.every(q=>/^\d{1,3}$/.test(q)&&Number(q)<=255))return null;
    const [a,b,c,d]=quad.map(Number) as [number,number,number,number];
    out.push(a*256+b,c*256+d);
   }else if(/^[0-9a-f]{1,4}$/.test(item))out.push(Number.parseInt(item,16));
   else return null;
  }
  return out;
 };
 const head=side(halves[0]!),tail=halves.length===2?side(halves[1]!):[];
 if(!head||!tail)return null;
 if(halves.length===1)return head.length===8?head:null;
 const missing=8-head.length-tail.length;
 // '::' stands for at least one group of zeros.
 if(missing<1)return null;
 return [...head,...Array<number>(missing).fill(0),...tail];
}

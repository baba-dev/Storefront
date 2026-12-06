import {expect,test} from '@playwright/test';
import {get,post,registerMerchant} from './support';
const unique=(prefix:string)=>prefix+crypto.randomUUID().slice(0,8);

 test('register catalog pages are bounded, searchable and store scoped',async({request})=>{
  const m=await registerMerchant(request,'Register Catalog Pages');
  const prefix=unique('SEARCH-');
  for(let i=0;i<3;i++)await post(request,'/products',{name:prefix+' '+i,sku:prefix+'-'+i,currency:'INR',priceMinor:100,taxRateBps:0},m,201);
  const start='/pos/bootstrap?paged=1&limit=2&storeId='+m.storeId+'&search='+encodeURIComponent(prefix);
  type P={data:{products:Array<{variants:Array<{id:string}>}>;nextCursor:string|null}};
  const first=await get<P>(request,start);expect(first.data.products.flatMap(p=>p.variants)).toHaveLength(2);expect(first.data.nextCursor).toBeTruthy();
  const second=await get<P>(request,start+'&cursor='+first.data.nextCursor);expect(second.data.products.flatMap(p=>p.variants)).toHaveLength(1);expect(second.data.nextCursor).toBeNull();
  expect(new Set([...first.data.products,...second.data.products].flatMap(p=>p.variants.map(v=>v.id))).size).toBe(3);
  expect((await request.get('/api/v1/pos/bootstrap?paged=1&storeId='+crypto.randomUUID())).status()).toBe(404);
 });

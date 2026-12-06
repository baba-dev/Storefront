import {expect,test} from '@playwright/test';
import {registerMerchant,createStockedVariant,openRegister,post,get} from './support';
test('split refunds allocate exact original tender balances and cash drawer, with same-key recovery',async({request})=>{
 const m=await registerMerchant(request,'Original Tender Refund'),v=await createStockedVariant(request,m,2),shift=await openRegister(request,m,0);
 const saleKey=crypto.randomUUID(),sale=await post<{data:{id:string}}>(request,'/checkout',{registerSessionId:shift,idempotencyKey:saleKey,lines:[{variantId:v,quantity:2}],tenders:[{method:'cash',amountMinor:2000},{method:'external_card',amountMinor:3000,attestedByCashier:true}]},m,201,saleKey);
 const path='/orders/'+sale.data.id,order=await get<{data:{items:Array<{id:string}>}}>(request,path);
 const items=[{orderItemId:order.data.items[0]!.id,quantity:1,restock:true}];
 type Q={data:{amountMinor:number;payouts:Array<{method:string;amountMinor:number}>}};
 const quote=await post<Q>(request,path+'/return-quote',{items},m,200);
 expect(quote.data).toMatchObject({amountMinor:2500,payouts:[{method:'cash',amountMinor:1000},{method:'external_card',amountMinor:1500}]});
 const key=crypto.randomUUID(),body={idempotencyKey:key,method:'original',registerSessionId:shift,reason:'Split tender return',attestedByCashier:true,expectedRefundMinor:quote.data.amountMinor,expectedPayouts:quote.data.payouts,items};
 const wrong=await post<{error:{code:string}}>(request,path+'/returns',{...body,expectedRefundMinor:2501},m,409,key);expect(wrong.error.code).toBe('REFUND_QUOTE_CHANGED');
 const a=await post<Q>(request,path+'/returns',body,m,201,key),b=await post<Q>(request,path+'/returns',body,m,200,key);expect(a.data).toEqual(b.data);
 expect((await get<{data:{expectedCashMinor:number;cashRefundMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data).toMatchObject({expectedCashMinor:1000,cashRefundMinor:1000});
 const remaining=await post<Q>(request,path+'/return-quote',{items},m,200);expect(remaining.data.payouts).toEqual(quote.data.payouts);
 const key2=crypto.randomUUID();await post(request,path+'/returns',{...body,idempotencyKey:key2,expectedRefundMinor:remaining.data.amountMinor,expectedPayouts:remaining.data.payouts},m,201,key2);
 expect((await get<{data:{expectedCashMinor:number;cashRefundMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data).toMatchObject({expectedCashMinor:0,cashRefundMinor:2000});
 expect((await get<{data:{refundedMinor:number}}>(request,'/reports/summary')).data.refundedMinor).toBe(5000);
});

test('disjoint concurrent refunds cannot lose the final cash-rounding adjustment',async({request})=>{
 const m=await registerMerchant(request,'Concurrent Rounded Returns');
 const setting=await request.patch('/api/v1/organization',{data:{cashRoundingMinor:5},headers:{'x-csrf-token':m.csrfToken}});expect(setting.status()).toBe(200);
 const variants:string[]=[];
 for(const price of [2501,2502]){
  const p=await post<{data:{variantId:string}}>(request,'/products',{name:'Rounded test '+price,sku:'ROUND-'+crypto.randomUUID().slice(0,8),priceMinor:price,currency:'INR',taxRateBps:0},m);
  variants.push(p.data.variantId);await post(request,'/inventory/adjustments',{storeId:m.storeId,variantId:p.data.variantId,delta:1,reason:'Rounding fixture'},m);
 }
 const shift=await openRegister(request,m,0),key=crypto.randomUUID();
 const sale=await post<{data:{id:string;totalMinor:number}}>(request,'/checkout',{idempotencyKey:key,registerSessionId:shift,lines:variants.map(variantId=>({variantId,quantity:1})),tender:{method:'cash',amountMinor:5005}},m,201,key);
 expect(sale.data.totalMinor).toBe(5005);
 const path='/orders/'+sale.data.id,order=await get<{data:{items:{id:string}[]}}>(request,path);
 const entries=order.data.items.map(l=>[{orderItemId:l.id,quantity:1,restock:true}]);
 type Q={data:{amountMinor:number;payouts:{method:string;amountMinor:number}[]}};
 const quotes=await Promise.all(entries.map(items=>post<Q>(request,path+'/return-quote',{items},m,200)));
 const bodies=entries.map((items,i)=>({idempotencyKey:crypto.randomUUID(),registerSessionId:shift,method:'original',reason:'Concurrent rounded return',items,expectedRefundMinor:quotes[i]!.data.amountMinor,expectedPayouts:quotes[i]!.data.payouts}));
 const attempts=await Promise.all(bodies.map(body=>request.post('/api/v1'+path+'/returns',{data:body,headers:{'x-csrf-token':m.csrfToken,'idempotency-key':body.idempotencyKey}})));
 expect(attempts.map(x=>x.status()).sort()).toEqual([201,409]);
 const rejected=attempts.findIndex(x=>x.status()===409),remaining=entries[rejected]!;
 const fresh=await post<Q>(request,path+'/return-quote',{items:remaining},m,200),retryKey=crypto.randomUUID();
 await post(request,path+'/returns',{...bodies[rejected],idempotencyKey:retryKey,expectedRefundMinor:fresh.data.amountMinor,expectedPayouts:fresh.data.payouts},m,201,retryKey);
 expect((await get<{data:{refundedMinor:number}}>(request,'/reports/summary')).data.refundedMinor).toBe(5005);
 expect((await get<{data:{expectedCashMinor:number;cashRefundMinor:number}}>(request,'/register-sessions/'+shift+'/summary')).data).toMatchObject({expectedCashMinor:0,cashRefundMinor:5005});
});

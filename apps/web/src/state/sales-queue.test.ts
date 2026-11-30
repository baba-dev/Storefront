import {beforeEach,describe,expect,it,vi} from 'vitest';
import {StorefrontApiError} from '../lib/api';
import {offlineDB,listPendingSales,listSaleHistory,putPendingSale,claimPendingSale,
 purgeOfflineAccount,updatePendingSale,type Scope} from '../lib/offline-db';
import {retryPendingSale,retryDelayMs,submitCheckout,syncAllPending,type SaleSummary} from './sales-queue';
import type {Api,CheckoutBody,Receipt} from '../api';

const scope:Required<Scope>={accountId:'a1',organizationId:'o1',storeId:'s1',registerId:'r1'};
const other:Required<Scope>={...scope,storeId:'s2',registerId:'r2'};
const summary:SaleSummary={estimatedTotalMinor:1000,currency:'INR',itemCount:1,
 lines:[{name:'Mug',quantity:1}],method:'cash',createdLabel:'now'};
const body=(key='k1',method:CheckoutBody['tender']['method']='cash'):CheckoutBody=>({
 registerSessionId:'sess',idempotencyKey:key,lines:[{variantId:'v',quantity:1}],
 tender:{method,amountMinor:1000}
});
const receipt={order:{id:'server-order-1',number:'POS-77'}} as Receipt;
const apiWith=(checkout:Api['checkout'])=>({mode:'live',checkout} as unknown as Api);

beforeEach(async()=>{await offlineDB.pendingSales.clear();});

describe('write-ahead payment integrity',()=>{
 it('journals the immutable request BEFORE the first network packet',async()=>{
  const checkout=vi.fn(async ()=>{
   const rows=await listPendingSales('a1');
   expect(rows).toHaveLength(1);
   expect(rows[0]).toMatchObject({bodyJson:JSON.stringify(body()),idempotencyKey:'k1',status:'syncing'});
   return receipt;
  });
  const r=await submitCheckout({api:apiWith(checkout),scope,body:body(),summary,
   online:true,provisionalEnabled:true});
  expect(r.kind).toBe('confirmed');
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(await listPendingSales('a1')).toHaveLength(0);
  const hist=await listSaleHistory(scope);
  expect(hist).toHaveLength(1);
  expect(hist[0]).toMatchObject({status:'confirmed',confirmedOrderId:'server-order-1',
   confirmedOrderNumber:'POS-77'});
 });

 it('blocks payment submission if persistent device storage fails',async()=>{
  const spy=vi.spyOn(offlineDB.pendingSales,'add').mockRejectedValueOnce(new Error('QuotaExceededError'));
  const checkout=vi.fn();
  const r=await submitCheckout({api:apiWith(checkout),scope,body:body('quota'),
   summary,online:true,provisionalEnabled:false});
  expect(r.kind).toBe('rejected');
  if(r.kind==='rejected')expect(r.error.code).toBe('OFFLINE_STORAGE_UNAVAILABLE');
  expect(checkout).not.toHaveBeenCalled();
  spy.mockRestore();
 });

 it('does not contact the server when the atomic replay lease cannot be persisted',async()=>{
  const checkout=vi.fn();
  const spy=vi.spyOn(offlineDB.pendingSales,'put').mockRejectedValueOnce(new Error('QuotaExceededError'));
  const result=await submitCheckout({api:apiWith(checkout),scope,body:body('lease-storage'),
   summary,online:true,provisionalEnabled:false});
  spy.mockRestore();
  expect(result.kind).toBe('unconfirmed');
  if(result.kind==='unconfirmed')expect(result.error.code).toBe('OFFLINE_LEASE_UNAVAILABLE');
  expect(checkout).not.toHaveBeenCalled();
  expect((await listPendingSales('a1'))[0]?.idempotencyKey).toBe('lease-storage');
 });

 it('does not lose the original reference when the post-request journal write fails',async()=>{
  const checkout=vi.fn(async()=>{
   vi.spyOn(offlineDB.pendingSales,'put').mockRejectedValueOnce(new Error('disk full'));
   throw new StorefrontApiError('NETWORK_UNAVAILABLE','lost response',0);
  });
  const result=await submitCheckout({api:apiWith(checkout),scope,body:body('writeback-storage'),
   summary,online:true,provisionalEnabled:false});
  // Assert BEFORE restoring Vitest spies: restoreAllMocks clears this spy's call history.
  expect(checkout).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe('unconfirmed');
  if(result.kind==='unconfirmed')expect(result.error.code).toBe('OFFLINE_JOURNAL_UPDATE_FAILED');
  vi.restoreAllMocks();
  const records=await listPendingSales('a1');
  expect(records).toHaveLength(1);
  expect(records[0]!.idempotencyKey).toBe('writeback-storage');
  expect(records[0]!.bodyJson).toBe(JSON.stringify(body('writeback-storage')));
 });

 it('retains the same key when a response is lost AFTER server commit',async()=>{
  let committed=false;let serverStock=2;
  const seen:string[]=[];
  const checkout=vi.fn(async(b:CheckoutBody)=>{
   seen.push(b.idempotencyKey);
   if(!committed){committed=true;serverStock--;throw new StorefrontApiError('NETWORK_UNAVAILABLE','lost response',0);}
   return receipt;
  });
  const first=await submitCheckout({api:apiWith(checkout),scope,body:body('lost'),
   summary,online:true,provisionalEnabled:false});
  expect(first.kind).toBe('unconfirmed');
  const rows=await listPendingSales('a1');
  const next=await retryPendingSale(apiWith(checkout),rows[0]!,scope,true);
  expect(next.outcome).toBe('confirmed');
  expect(seen).toEqual(['lost','lost']);
  expect(serverStock).toBe(1);
  expect((await listSaleHistory(scope))[0]?.confirmedOrderId).toBe('server-order-1');
 });

 it('marks server 409/422/403 rejection as a retained manager conflict',async()=>{
  for(const status of [409,422,403]){
   const r=await submitCheckout({api:apiWith(async()=>{
    throw new StorefrontApiError('STOCK_CONFLICT','sold out',status);
   }),scope,body:body('reject-'+status),summary,online:true,provisionalEnabled:false});
   expect(r.kind).toBe('rejected');
   if(r.kind==='rejected')expect(r.pendingKey,'retained for manager review').toContain('reject-'+status);
  }
  expect((await listPendingSales('a1')).map(r=>r.status)).toEqual(['conflict','conflict','conflict']);
 });

 it('accepts provisional cash only with explicit offline permission, never card or UPI',async()=>{
  const checkout=vi.fn();
  const disallowed=await submitCheckout({api:apiWith(checkout),scope,body:body('disabled'),summary,
   online:false,provisionalEnabled:false});
  expect(disallowed.kind).toBe('rejected');
  const provisional=await submitCheckout({api:apiWith(checkout),scope,body:body('cash-provisional'),
   summary,online:false,provisionalEnabled:true});
  expect(provisional.kind).toBe('provisional');
  for(const tender of ['external_card','manual_upi'] as const){
   const noncash=await submitCheckout({api:apiWith(checkout),scope,
    body:body(tender,tender),summary:{...summary,method:tender},
    online:false,provisionalEnabled:true});
   expect(noncash.kind).toBe('rejected');
  }
  expect(checkout).not.toHaveBeenCalled();
  expect((await listPendingSales('a1'))[0]).toMatchObject({status:'provisional'});
 });
});

describe('atomic multi-tab recovery',()=>{
 it('leases only one tab; the second tab cannot checkout while the first is in flight',async()=>{
  const rec=await putPendingSale(scope,{idempotencyKey:'two-tabs',body:body('two-tabs'),
   summary,status:'provisional'});
  let release!:()=>void;
  const latch=new Promise<void>(resolve=>{release=resolve;});
  const checkout=vi.fn(async()=>{await latch;return receipt;});
  const first=retryPendingSale(apiWith(checkout),rec,scope,true);
  // Allow the transaction claim to enter and persist before the second tab runs.
  await new Promise(resolve=>setTimeout(resolve,20));
  const second=await retryPendingSale(apiWith(checkout),rec,scope,true);
  expect(second.outcome).toBe('busy');
  release();const result=await first;
  expect(result.outcome).toBe('confirmed');
  expect(checkout).toHaveBeenCalledTimes(1);
 });

 it('recovers a lease after browser crash without changing checkout payload or key',async()=>{
  const rec=await putPendingSale(scope,{idempotencyKey:'crash-restart',body:body('crash-restart'),
   summary,status:'unconfirmed'});
  const claim=await claimPendingSale(rec.key,scope,true);
  expect(claim?.leaseToken).toBeDefined();
  expect(await claimPendingSale(rec.key,scope,true)).toBeNull();
  await updatePendingSale(rec.key,{leaseExpiresAt:Date.now()-1});
  const res=await retryPendingSale(apiWith(async()=>receipt),rec,scope,true);
  expect(res.outcome).toBe('confirmed');
 });

 it('enforces full account, organization, store and register identity on replay',async()=>{
  const rec=await putPendingSale(scope,{idempotencyKey:'scope-protected',body:body('scope-protected'),
   summary,status:'provisional'});
  const checkout=vi.fn();
  for(const wrong of [
   {...scope,accountId:'another'}, {...scope,organizationId:'another'},
   {...scope,storeId:'another'}, {...scope,registerId:'another'}
  ]){
   expect((await retryPendingSale(apiWith(checkout),rec,wrong,true)).outcome).toBe('blocked');
  }
  expect(checkout).not.toHaveBeenCalled();
  expect((await listPendingSales(scope.accountId,scope.organizationId,other.storeId,
   other.registerId))).toHaveLength(0);
 });

 it('does not alter an existing queued payload on idempotency-key reuse',async()=>{
  const rec=await putPendingSale(scope,{idempotencyKey:'same-key',body:body('same-key'),
   summary,status:'provisional'});
  await expect(putPendingSale(scope,{idempotencyKey:'same-key',
   body:{...body('same-key'),tender:{method:'cash',amountMinor:9999}},
   summary,status:'provisional'})).rejects.toThrow('OFFLINE_IDEMPOTENCY_CONFLICT');
  expect((await listPendingSales('a1'))[0]!.bodyJson).toBe(rec.bodyJson);
 });

 it('retries sequentially and respects persisted backoff before resubmitting',async()=>{
  for(const k of ['a','b','c'])await putPendingSale(scope,{idempotencyKey:k,
   body:body(k),summary,status:'unconfirmed'});
  const calls:string[]=[];
  const api=apiWith(async(b)=>{
   calls.push(b.idempotencyKey);
   if(b.idempotencyKey==='b')throw new StorefrontApiError('NETWORK_UNAVAILABLE','outage',0);
   return receipt;
  });
  const results=await syncAllPending(api,scope);
  expect(calls).toEqual(['a','b']);
  expect(results.map(r=>r.outcome)).toEqual(['confirmed','still_pending']);
  // The backoff applies to 'b', but the independent 'c' sale can recover.
  const resumed=await syncAllPending(api,scope);
  expect(resumed.map(r=>r.outcome)).toEqual(['confirmed']);
  expect(calls).toEqual(['a','b','c']);
  const blocked=await syncAllPending(api,scope);
  expect(blocked).toHaveLength(0);
  expect(retryDelayMs(4,'b')).toBeGreaterThan(retryDelayMs(1,'b'));
 });
});

describe('logout and local scope',()=>{
 it('purges only explicitly selected account data',async()=>{
  await putPendingSale(scope,{idempotencyKey:'mine',body:body('mine'),summary,status:'unconfirmed'});
  await putPendingSale({...scope,accountId:'other'},{idempotencyKey:'theirs',body:body('theirs'),
   summary,status:'unconfirmed'});
  await purgeOfflineAccount('a1');
  expect(await listPendingSales('a1')).toHaveLength(0);
  expect(await listPendingSales('other')).toHaveLength(1);
 });
});

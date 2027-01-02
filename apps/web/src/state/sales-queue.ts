import { StorefrontApiError } from '../lib/api';
import { describeError, type FriendlyError } from '../lib/errors';
import type { Api, CheckoutBody, Receipt } from '../api';
import { claimPendingSale, finishPendingSale, listPendingSales, matchesSaleScope,
 putPendingSale, type PendingSaleRecord, type Scope } from '../lib/offline-db';

/** Display-only snapshot stored beside the immutable checkout request. */
export type SaleSummary = { estimatedTotalMinor: number; currency: string; itemCount: number;
 lines: { name: string; quantity: number }[]; method: CheckoutBody['tender']['method']; createdLabel: string };

export type SubmitResult =
 | {kind:'confirmed';receipt:Receipt}
 | {kind:'unconfirmed';pendingKey:string;error:FriendlyError}
 | {kind:'provisional';pendingKey:string}
 | {kind:'rejected';error:FriendlyError;pendingKey?:string};

export const isOutcomeUnknown=(e:unknown):boolean=>
 e instanceof StorefrontApiError&&(e.status===0||e.status>=500||e.status===408);

const storageError=()=>describeError(new StorefrontApiError('OFFLINE_STORAGE_UNAVAILABLE',
 'The sale could not be saved on this device. No request was sent and payment must not be recorded. Check browser storage and try again.',422));
const retryError=()=>describeError(new StorefrontApiError('OFFLINE_REPLAY_BUSY',
 'Another tab is already checking this payment. Review the recovery queue before taking payment again.',409));
const scopeError=()=>describeError(new StorefrontApiError('OFFLINE_SCOPE_MISMATCH',
 'This sale belongs to another account, business, store, or register. It cannot be replayed here.',403));
const leaseError=()=>describeError(new StorefrontApiError('OFFLINE_LEASE_UNAVAILABLE',
 'The saved payment could not be locked for safe replay. No request was sent. Do not start another charge; retry once device storage recovers.',503));
const journalError=()=>describeError(new StorefrontApiError('OFFLINE_JOURNAL_UPDATE_FAILED',
 'The payment request may have reached the server, but the recovery journal could not be updated. Do not charge again; retry the original reference after device storage recovers.',503));

export function retryDelayMs(attempts:number,key:string):number{
 const exp=Math.min(6,Math.max(0,attempts-1));
 const base=Math.min(30*60_000,15_000*2**exp);
 // Stable jitter across browser restarts; prevents synchronized POS storms.
 let hash=0;for(let i=0;i<key.length;i++)hash=(Math.imul(hash,31)+key.charCodeAt(i))|0;
 return Math.round(base*(.9+(Math.abs(hash%21)/100)));
}

export async function submitCheckout(args:{
 api:Api;scope:Required<Scope>;body:CheckoutBody;summary:SaleSummary;
 online:boolean;provisionalEnabled:boolean;
}):Promise<SubmitResult>{
 const {api,scope,body,summary,online,provisionalEnabled}=args;
 const offline=describeError(new StorefrontApiError('NETWORK_UNAVAILABLE','Offline',0));
 const isSingleCash=!body.loyaltyRedeemPoints&&body.tender.method==='cash'&&(!body.tenders||(body.tenders.length===1&&body.tenders[0]?.method==='cash'));
 if(!online&&(!provisionalEnabled||!isSingleCash))
  return {kind:'rejected',error:offline};
 if(!online&&isSingleCash&&summary.method!=='cash')
  return {kind:'rejected',error:offline};
 let record:PendingSaleRecord;
 try{
  // WRITE AHEAD: never initiate checkout unless the immutable request is on disk.
  record=await putPendingSale(scope,{idempotencyKey:body.idempotencyKey,body:online?body:{...body,provisional:true},summary,
   status:online?'unconfirmed':'provisional'});
 }catch{
  return {kind:'rejected',error:storageError()};
 }
 if(!online)return {kind:'provisional',pendingKey:record.key};
 const result=await retryPendingSale(api,record,scope,true);
 if(result.outcome==='confirmed')return {kind:'confirmed',receipt:result.receipt};
 if(result.outcome==='conflict')return {kind:'rejected',error:result.error,pendingKey:record.key};
 return {kind:'unconfirmed',pendingKey:record.key,
  error:result.outcome==='still_pending'?result.error:retryError()};
}

export type RetryResult =
 | {key:string;outcome:'confirmed';receipt:Receipt}
 | {key:string;outcome:'still_pending'|'conflict'|'blocked';error:FriendlyError}
 | {key:string;outcome:'busy'};

/** CAS IndexedDB lease + server idempotency. Replaying an unknown HTTP result is safe. */
export async function retryPendingSale(
 api:Api,record:PendingSaleRecord,scope:Required<Scope>,force=false
):Promise<RetryResult>{
 if(!matchesSaleScope(record,scope))return {key:record.key,outcome:'blocked',error:scopeError()};
 let leased:PendingSaleRecord|null;
 try { leased=await claimPendingSale(record.key,scope,force); }
 catch { return {key:record.key,outcome:'still_pending',error:leaseError()}; }
 if(!leased)return {key:record.key,outcome:'busy'};
 const token=leased.leaseToken!;
 try{
  const body=JSON.parse(leased.bodyJson) as CheckoutBody;
  if(body.idempotencyKey!==leased.idempotencyKey||
   typeof body.registerSessionId!=='string')throw Error('IMMUTABLE_REQUEST_MISMATCH');
  const receipt=await api.checkout(body);
  // Once the server returned a confirmed receipt, a LOCAL IndexedDB failure
  // cannot turn that real payment into a rejected/cancelled transaction.
  // The original journal remains and is safely idempotent on a later retry.
  try{
   await finishPendingSale(leased.key,token,{
    status:'confirmed',orderId:receipt.order.id,orderNumber:receipt.order.number
   });
  }catch{/* Checkout is server-confirmed; preserve the original journal for retry. */}
  return {key:leased.key,outcome:'confirmed',receipt};
 }catch(error){
  const friendly=describeError(error);
  if(isOutcomeUnknown(error)||(error instanceof StorefrontApiError&&error.status===429)){
   const retryAfter=error instanceof StorefrontApiError&&error.status===429?
    120000:retryDelayMs(leased.attempts,leased.idempotencyKey);
   const stored=await finishPendingSale(leased.key,token,{status:leased.originStatus??'unconfirmed',
    errorCode:friendly.code,errorMessage:friendly.message,nextRetryAt:Date.now()+retryAfter})
    .catch(()=>false);
   return {key:leased.key,outcome:'still_pending',error:stored?friendly:journalError()};
  }
  if(friendly.kind==='auth'){
   const stored=await finishPendingSale(leased.key,token,{status:leased.originStatus??'unconfirmed',
    errorCode:friendly.code,errorMessage:friendly.message,nextRetryAt:Date.now()+60000})
    .catch(()=>false);
   return {key:leased.key,outcome:'still_pending',error:stored?friendly:journalError()};
  }
  const failure=error instanceof Error&&error.message==='IMMUTABLE_REQUEST_MISMATCH'?
    describeError(new StorefrontApiError('IMMUTABLE_REQUEST_MISMATCH',
     'The saved sale is corrupted. Manager review is required; it cannot be replayed.',409)):friendly;
  const stored=await finishPendingSale(leased.key,token,{status:'conflict',errorCode:failure.code,
   errorMessage:failure.message}).catch(()=>false);
  // If storage could not retain the rejection, never claim a resolved
  // manager-review state that is missing from the local journal.
  return stored?{key:leased.key,outcome:'conflict',error:failure}:
   {key:leased.key,outcome:'still_pending',error:journalError()};
 }
}

/** Only the authenticated current register is eligible; never replay across tenants. */
export async function syncAllPending(api:Api,scope:Required<Scope>):Promise<RetryResult[]>{
 const rows=(await listPendingSales(scope.accountId,scope.organizationId,scope.storeId,
  scope.registerId)).filter(r=>r.status==='provisional'||r.status==='unconfirmed'||r.status==='syncing');
 const results:RetryResult[]=[];
 for(const row of rows){
  if((row.nextRetryAt??0)>Date.now()&&!row.leaseToken)continue;
  const result=await retryPendingSale(api,row,scope);
  if(result.outcome==='busy')continue;
  results.push(result);
  if(result.outcome==='blocked'||result.outcome==='still_pending')break;
 }
 return results;
}

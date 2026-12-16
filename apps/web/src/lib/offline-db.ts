import Dexie, { liveQuery, type Table } from 'dexie';
import { useEffect, useState } from 'react';

/**
 * Offline storage. NOT a payment/order authority.
 *
 * - Every record is namespaced by account + organization + store (+ register). Demo mode uses the reserved
 *   account id "demo" so demo rows can never be read by, or leak into, a real merchant session.
 * - Authenticated API responses are NOT cached here except the catalog needed to keep selling read-only.
 * - Unsynced sales are never claimed to be synchronized: they carry an explicit status until the server accepts them.
 * - Everything for an account is purged on logout (after the user resolves unsynced sales).
 */
export type Scope = { accountId: string; organizationId: string; storeId: string; registerId?: string };

export type CatalogCacheRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  variantId: string; name: string; barcode?: string; barcodeAliases?: string[]; priceMinor: number;
  currency: string; updatedAt: number;
  /** Extra denormalised fields used to rebuild the sellable list offline. */
  imageUrl?: string | null; sku?: string; productName?: string; variantName?: string; categoryId?: string | null; taxRateBps?: number; taxMode?:'exclusive'|'inclusive'; trackStock?: boolean;trackingMode?:'none'|'serial';batchTracking?:boolean;measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;unit?:string;
};
export type CartDraftRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  registerId: string; dataJson: string; updatedAt: number;
  kind?: 'current' | 'held' | 'session' | 'cache' | 'me'; label?: string;
};
export type PendingSaleStatus = 'unconfirmed' | 'provisional' | 'syncing' | 'conflict' | 'confirmed' | 'resolved';
export type PendingSaleRecord = {
  key: string; accountId: string; organizationId: string; storeId: string; registerId: string;
  idempotencyKey: string; bodyJson: string; /** display snapshot only */ summaryJson: string;
  status: PendingSaleStatus; /** The original classification survives replay/expired leases. */
  originStatus?: 'unconfirmed' | 'provisional';
  errorCode?: string; errorMessage?: string; attempts: number; createdAt: number; updatedAt: number;
  leaseToken?: string; leaseExpiresAt?: number; nextRetryAt?: number;
  confirmedOrderId?: string; confirmedOrderNumber?: string; confirmedAt?: number;
  resolutionNote?: string; resolutionActorId?: string; resolvedAt?: number;
};

export type PendingReturn = {key:string;accountId:string;organizationId:string;orderId:string;orderNumber:string;bodyJson:string;idempotencyKey:string;createdAt:number};
class StorefrontOfflineDB extends Dexie {
  pendingReturns!: Table<PendingReturn,string>;
  catalog!: Table<CatalogCacheRecord, string>;
  drafts!: Table<CartDraftRecord, string>;
  pendingSales!: Table<PendingSaleRecord, string>;
  constructor() {
    super('storefront-offline');
    this.version(1).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId',
    });
    this.version(2).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId, kind',
      pendingSales: 'key, accountId, organizationId, storeId, registerId, status, createdAt',
    });
    // Non-destructive upgrade: preserve all existing queued sales and their keys.
    this.version(3).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId, kind',
      pendingSales: 'key, accountId, organizationId, storeId, registerId, idempotencyKey, status, createdAt, nextRetryAt',
    });
    // Unresolved refund obligations survive reload and account-cache purges.
    this.version(4).stores({pendingReturns:'key, accountId, organizationId, orderId'});
  }
}
export const offlineDB = new StorefrontOfflineDB();

export const DEMO_ACCOUNT_ID = 'demo';
const base = (s: Scope) => `${s.accountId}:${s.organizationId}:${s.storeId}`;

/** Tiny reactive query hook over Dexie liveQuery (keeps the dependency list small). */
export function useLiveQuery<T>(query: () => Promise<T>, deps: readonly unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: () => undefined });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

/* ---------- catalog cache (read-only selling when offline) ---------- */
export async function replaceCatalogCache(scope: Scope, rows: Omit<CatalogCacheRecord, 'key' | 'accountId' | 'organizationId' | 'storeId' | 'updatedAt'>[]): Promise<void> {
  const now = Date.now();
  await offlineDB.transaction('rw', offlineDB.catalog, async () => {
    await offlineDB.catalog.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId }).delete();
    await offlineDB.catalog.bulkPut(rows.map((r) => ({ ...r, key: `${base(scope)}:${r.variantId}`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, updatedAt: now })));
  });
}
export async function readCatalogCache(scope: Scope): Promise<{ rows: CatalogCacheRecord[]; updatedAt: number | null }> {
  const rows = await offlineDB.catalog.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId }).toArray();
  return { rows, updatedAt: rows.reduce<number | null>((m, r) => (m === null || r.updatedAt > m ? r.updatedAt : m), null) };
}

/* ---------- cart drafts + held carts ---------- */
const currentKey = (s: Scope) => `${base(s)}:${s.registerId}:current`;
export async function saveCurrentCart(scope: Scope, data: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: currentKey(scope), accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'current' });
}
export async function loadCurrentCart<T>(scope: Scope): Promise<T | null> {
  if (!scope.registerId) return null;
  const row = await offlineDB.drafts.get(currentKey(scope));
  if (!row) return null;
  return JSON.parse(row.dataJson) as T;
}
export async function deleteCurrentCart(scope: Scope): Promise<void> { if (scope.registerId) await offlineDB.drafts.delete(currentKey(scope)); }
export async function holdCart(scope: Scope, id: string, label: string, data: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: `${base(scope)}:${scope.registerId}:held:${id}`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'held', label });
}
export async function listHeldCarts(scope: Scope): Promise<CartDraftRecord[]> {
  if (!scope.registerId) return [];
  const rows = await offlineDB.drafts.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId }).toArray();
  return rows.filter((r) => r.kind === 'held').sort((a, b) => b.updatedAt - a.updatedAt);
}
export const deleteHeldCart = (key: string): Promise<void> => offlineDB.drafts.delete(key);

/** Atomic hold/resume: never leave a duplicate current draft after a crash.
 * Only the selected account/org/store/register may participate. No network or payment effects.
 */
export async function transitionCartDraft<T>(scope: Required<Scope>, input:{
 previous?: {id:string;label:string;data:T}; resumeKey?:string;
}):Promise<T|null>{
 if(!input.previous&&!input.resumeKey)throw Error('EMPTY_DRAFT_TRANSITION');
 return offlineDB.transaction('rw',offlineDB.drafts,async()=>{
  let resumed:T|null=null;
  if(input.resumeKey){
   const row=await offlineDB.drafts.get(input.resumeKey);
   if(!row||row.kind!=='held'||row.accountId!==scope.accountId||row.organizationId!==scope.organizationId||
    row.storeId!==scope.storeId||row.registerId!==scope.registerId)throw Error('HELD_CART_SCOPE_OR_MISSING');
   resumed=JSON.parse(row.dataJson) as T;
   if(!resumed||typeof resumed!=='object'||!Array.isArray((resumed as {lines?:unknown}).lines))throw Error('INVALID_HELD_CART');
  }
  if(input.previous){
   const p=input.previous;
   await offlineDB.drafts.add({key:`${base(scope)}:${scope.registerId}:held:${p.id}`,accountId:scope.accountId,
    organizationId:scope.organizationId,storeId:scope.storeId,registerId:scope.registerId,
    dataJson:JSON.stringify(p.data),updatedAt:Date.now(),kind:'held',label:p.label});
  }
  if(resumed!==null)await saveCurrentCart(scope,resumed);
  else await deleteCurrentCart(scope);
  if(input.resumeKey)await offlineDB.drafts.delete(input.resumeKey);
  return resumed;
 });
}

/* ---------- durable checkout journal ---------- */
/** All sale payloads are immutable once written: retries must use the same body and key. */
export async function putPendingSale(scope: Required<Scope>, input: {
 idempotencyKey:string;body:unknown;summary:unknown;status:'unconfirmed'|'provisional'
}):Promise<PendingSaleRecord>{
 const timestamp=Date.now();
 const key=`${base(scope)}:${scope.registerId}:${input.idempotencyKey}`;
 const bodyJson=JSON.stringify(input.body),summaryJson=JSON.stringify(input.summary);
 return offlineDB.transaction('rw',offlineDB.pendingSales,async()=>{
  const matching=await offlineDB.pendingSales.where('idempotencyKey').equals(input.idempotencyKey).toArray();
  for(const other of matching){
   if(other.key!==key||other.bodyJson!==bodyJson||other.accountId!==scope.accountId||
    other.organizationId!==scope.organizationId||other.storeId!==scope.storeId||
    other.registerId!==scope.registerId)throw Error('OFFLINE_IDEMPOTENCY_CONFLICT');
   return other;
  }
  const rec:PendingSaleRecord={key,accountId:scope.accountId,organizationId:scope.organizationId,
   storeId:scope.storeId,registerId:scope.registerId,
   idempotencyKey:input.idempotencyKey,bodyJson,summaryJson,
   status:input.status,originStatus:input.status,attempts:0,createdAt:timestamp,
   updatedAt:timestamp,nextRetryAt:0};
  await offlineDB.pendingSales.add(rec);
  return rec;
 });
}
export function matchesSaleScope(record:PendingSaleRecord,scope:Required<Scope>):boolean{
 return record.accountId===scope.accountId&&record.organizationId===scope.organizationId&&
  record.storeId===scope.storeId&&record.registerId===scope.registerId;
}
export async function listPendingSales(accountId:string,organizationId?:string,
 storeId?:string,registerId?:string):Promise<PendingSaleRecord[]>{
 const rows=await offlineDB.pendingSales.where('accountId').equals(accountId).toArray();
 return rows.filter(r=>r.status!=='confirmed'&&r.status!=='resolved'&&
  (organizationId===undefined||r.organizationId===organizationId)&&
  (storeId===undefined||r.storeId===storeId)&&
  (registerId===undefined||r.registerId===registerId))
  .sort((a,b)=>a.createdAt-b.createdAt);
}
/** Confirmed records remain in a local review log, but do not block logout. */
export async function listSaleHistory(scope:Required<Scope>):Promise<PendingSaleRecord[]>{
 const rows=await offlineDB.pendingSales.where('accountId').equals(scope.accountId).toArray();
 return rows.filter(r=>matchesSaleScope(r,scope)&&
  (r.status==='confirmed'||r.status==='resolved'))
  .sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,50);
}
export async function getScopedPendingSale(key:string,scope:Required<Scope>):Promise<PendingSaleRecord|null>{
 const rec=await offlineDB.pendingSales.get(key);
 return rec&&matchesSaleScope(rec,scope)?rec:null;
}
export async function claimPendingSale(key:string,scope:Required<Scope>,force=false):
 Promise<PendingSaleRecord|null>{
 return offlineDB.transaction('rw',offlineDB.pendingSales,async()=>{
  const rec=await offlineDB.pendingSales.get(key),timestamp=Date.now();
  if(!rec||!matchesSaleScope(rec,scope)||rec.status==='conflict'||
   rec.status==='confirmed'||rec.status==='resolved')return null;
  if(rec.leaseToken&&(rec.leaseExpiresAt??0)>timestamp)return null;
  if(!force&&(rec.nextRetryAt??0)>timestamp)return null;
  const leased:PendingSaleRecord={...rec,status:'syncing',leaseToken:crypto.randomUUID(),
   leaseExpiresAt:timestamp+90000,attempts:rec.attempts+1,updatedAt:timestamp};
  await offlineDB.pendingSales.put(leased);
  return leased;
 });
}
export async function finishPendingSale(key:string,token:string,final:{
 status:'confirmed'|'conflict'|'unconfirmed'|'provisional';
 errorCode?:string;errorMessage?:string;nextRetryAt?:number;
 orderId?:string;orderNumber?:string;
}):Promise<boolean>{
 return offlineDB.transaction('rw',offlineDB.pendingSales,async()=>{
  const current=await offlineDB.pendingSales.get(key);
  if(!current||current.leaseToken!==token)return false;
  const timestamp=Date.now();
  await offlineDB.pendingSales.put({...current,status:final.status,
   leaseToken:undefined,leaseExpiresAt:undefined,
   errorCode:final.errorCode,errorMessage:final.errorMessage,
   nextRetryAt:final.nextRetryAt??0,
   confirmedOrderId:final.orderId??current.confirmedOrderId,
   confirmedOrderNumber:final.orderNumber??current.confirmedOrderNumber,
   confirmedAt:final.status==='confirmed'?timestamp:current.confirmedAt,
   updatedAt:timestamp});
  return true;
 });
}
export async function resolvePendingConflict(key:string,scope:Required<Scope>,
 actorId:string,reason:string):Promise<void>{
 if(reason.trim().length<12)throw Error('A meaningful resolution note is required.');
 await offlineDB.transaction('rw',offlineDB.pendingSales,async()=>{
  const rec=await offlineDB.pendingSales.get(key);
  if(!rec||!matchesSaleScope(rec,scope)||rec.status!=='conflict')
   throw Error('This sale is no longer an unresolved conflict in this register.');
  await offlineDB.pendingSales.put({...rec,status:'resolved',resolutionNote:reason.trim(),
   resolutionActorId:actorId,resolvedAt:Date.now(),updatedAt:Date.now()});
 });
}
/** Never destroy a provisional or possibly committed sale using a normal UI action. */
export async function deletePendingSale(key:string):Promise<void>{
 const rec=await offlineDB.pendingSales.get(key);
 if(rec&&rec.status!=='confirmed'&&rec.status!=='resolved')
  throw Error('UNRESOLVED_SALE_CANNOT_BE_DELETED');
 await offlineDB.pendingSales.delete(key);
}
export const updatePendingSale=(key:string,patch:Partial<PendingSaleRecord>)=>
 offlineDB.pendingSales.update(key,{...patch,updatedAt:Date.now()});

/* ---------- purge ---------- */
export async function purgeOfflineAccount(accountId: string): Promise<void> {
  await offlineDB.transaction('rw', offlineDB.catalog, offlineDB.drafts, offlineDB.pendingSales, async () => {
    await offlineDB.catalog.where('accountId').equals(accountId).delete();
    await offlineDB.drafts.where('accountId').equals(accountId).delete();
    await offlineDB.pendingSales.where('accountId').equals(accountId).delete();
  });
}
/** Purge all local merchant state for security-sensitive global logout. */
export async function purgeAllOfflineData(): Promise<void> {
  await Promise.all([offlineDB.catalog.clear(), offlineDB.drafts.clear(), offlineDB.pendingSales.clear()]);
}

/* ---------- last-known open shift (so a reload while offline can keep selling provisional cash) ---------- */
export async function cacheSession(scope: Scope, session: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: `${base(scope)}:${scope.registerId}:session`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(session), updatedAt: Date.now(), kind: 'session' });
}
export async function readCachedSession<T>(scope: Scope): Promise<T | null> {
  if (!scope.registerId) return null;
  const row = await offlineDB.drafts.get(`${base(scope)}:${scope.registerId}:session`);
  try { return row ? (JSON.parse(row.dataJson) as T) : null; } catch { return null; }
}
export const clearCachedSession = async (scope: Scope): Promise<void> => { if (scope.registerId) await offlineDB.drafts.delete(`${base(scope)}:${scope.registerId}:session`); };

/* ---------- small JSON read-through caches (registers, categories) + last signed-in identity ---------- */
type CacheScope = { accountId: string; organizationId: string };
const cacheKey = (s: CacheScope, name: string) => `${s.accountId}:${s.organizationId}:cache:${name}`;
export async function putJsonCache(scope: CacheScope, name: string, data: unknown): Promise<void> {
  await offlineDB.drafts.put({ key: cacheKey(scope, name), accountId: scope.accountId, organizationId: scope.organizationId, storeId: '', registerId: '', dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'cache' });
}
export async function getJsonCache<T>(scope: CacheScope, name: string): Promise<T | null> {
  const row = await offlineDB.drafts.get(cacheKey(scope, name));
  try { return row ? (JSON.parse(row.dataJson) as T) : null; } catch { return null; }
}
/** Last identity for offline restarts. Holds profile/role/store names only: never tokens, passwords or the CSRF token. */
export async function cacheLastMe(kind: 'live' | 'demo', accountId: string, organizationId: string, me: unknown): Promise<void> {
  await offlineDB.drafts.put({ key: `last-me:${kind}`, accountId, organizationId, storeId: '', registerId: '', dataJson: JSON.stringify(me), updatedAt: Date.now(), kind: 'me' });
}
export async function readLastMe<T>(kind: 'live' | 'demo'): Promise<T | null> {
  const row = await offlineDB.drafts.get(`last-me:${kind}`);
  // An offline identity is only usable when it was verified recently.
  if(!row||Date.now()-row.updatedAt>12*60*60*1000||row.updatedAt>Date.now()+60000)return null;
  try { return JSON.parse(row.dataJson) as T; } catch { return null; }
}

export const pendingReturnKey=(accountId:string,organizationId:string,orderId:string)=>JSON.stringify([accountId,organizationId,orderId]);
export async function listPendingReturns(accountId:string,organizationId?:string):Promise<PendingReturn[]>{
 const rows=await offlineDB.pendingReturns.where('accountId').equals(accountId).toArray();
 return rows.filter(r=>organizationId===undefined||r.organizationId===organizationId);
}
export async function putPendingReturn(scope:{accountId:string;organizationId:string},order:{id:string;number:string},body:{idempotencyKey:string}):Promise<PendingReturn>{
 const key=pendingReturnKey(scope.accountId,scope.organizationId,order.id),bodyJson=JSON.stringify(body);
 return offlineDB.transaction('rw',offlineDB.pendingReturns,async()=>{
  const prior=await offlineDB.pendingReturns.get(key);
  if(prior){if(prior.bodyJson!==bodyJson)throw Error('An unresolved refund already exists. Recover its original reference first.');return prior;}
  const row={key,...scope,orderId:order.id,orderNumber:order.number,bodyJson,idempotencyKey:body.idempotencyKey,createdAt:Date.now()};
  await offlineDB.pendingReturns.add(row);return row;
 });
}
export async function finishPendingReturn(row:PendingReturn):Promise<void>{
 await offlineDB.transaction('rw',offlineDB.pendingReturns,async()=>{
  const prior=await offlineDB.pendingReturns.get(row.key);
  if(prior?.idempotencyKey===row.idempotencyKey&&prior.bodyJson===row.bodyJson)await offlineDB.pendingReturns.delete(row.key);
 });
}

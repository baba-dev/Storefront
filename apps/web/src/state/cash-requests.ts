/**
 * Write-ahead references for register cash movements and shift closing.
 *
 * A lost HTTP response must never make the UI invent a fresh payment/movement
 * reference after refresh. This is scoped to the user, business and shift.
 * No cookies, access tokens, card references or auth secrets are stored.
 *
 * Browser storage is not a permanent backup; managers must also reconcile
 * against the Worker ledger after device eviction or loss.
 */
export type DrawerIntent = 'movement' | 'close';
export type DrawerScope = { accountId:string; organizationId:string; sessionId:string };
export type PendingDrawerMovement = {
  idempotencyKey:string; amountMinor:number; reason:string; sessionId:string
};
export type PendingDrawerClose = {
  idempotencyKey:string; countedCashMinor:number; notes?:string; sessionId:string;
  registerId?:string
};

const prefix='storefront:pending-drawer:v1:';
const keyFor=(intent:DrawerIntent,scope:DrawerScope)=>
  prefix+[intent,scope.accountId,scope.organizationId,scope.sessionId].map(encodeURIComponent).join(':');

export function readDrawerPending<T extends {idempotencyKey:string;sessionId:string}>(
 intent:DrawerIntent,scope:DrawerScope
):T|null {
 try{
  const raw=localStorage.getItem(keyFor(intent,scope));
  if(!raw)return null;
  const value=JSON.parse(raw) as Partial<T>;
  return typeof value.idempotencyKey==='string' &&
    value.idempotencyKey.length>0 &&
    value.sessionId===scope.sessionId ? value as T : null;
 }catch{return null;}
}

/** Throws before any network operation if the reference cannot be preserved. */
export function stageDrawerPending<T extends {idempotencyKey:string;sessionId:string}>(
 intent:DrawerIntent,scope:DrawerScope,payload:T
):void {
 if(payload.sessionId!==scope.sessionId)throw Error('Drawer request belongs to another shift');
 const key=keyFor(intent,scope);
 const previous=localStorage.getItem(key);
 if(previous){
  const prior=JSON.parse(previous) as T;
  if(prior.idempotencyKey!==payload.idempotencyKey ||
    JSON.stringify(prior)!==JSON.stringify(payload))
   throw Error('Unresolved drawer operation already exists for this shift');
 }else{
  localStorage.setItem(key,JSON.stringify(payload));
 }
 if(localStorage.getItem(key)!==JSON.stringify(payload))
  throw Error('Drawer request reference was not preserved');
}

export function clearDrawerPending(intent:DrawerIntent,scope:DrawerScope):void {
 try{localStorage.removeItem(keyFor(intent,scope));}catch{ /* retry remains safe if stale */ }
}

/** Used after reload when the server already closed the shift and its old
 * CloseShift modal cannot be mounted. Only matching user/org/register keys.
 */
export function findUnconfirmedClose(
 accountId:string,organizationId:string,registerId:string
):PendingDrawerClose|null {
 try{
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i);
   if(!key||!key.startsWith(prefix+'close:'))continue;
   const value=JSON.parse(localStorage.getItem(key)??'null') as PendingDrawerClose|null;
   if(!value||value.registerId!==registerId||!value.sessionId)continue;
   if(key===keyFor('close',{accountId,organizationId,sessionId:value.sessionId}))
    return value;
  }
 }catch{/* storage unavailable; server ledger remains authoritative */}
 return null;
}

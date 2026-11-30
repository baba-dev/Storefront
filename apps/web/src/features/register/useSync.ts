import { useEffect, useRef } from 'react';
import { useToast } from '@storefront/ui';
import { useSession } from '../../state/session';
import { isOnline, useConnectivity } from '../../state/connectivity';
import { syncAllPending } from '../../state/sales-queue';
import { listPendingSales, type Scope } from '../../lib/offline-db';
import { useQueryClient } from '@tanstack/react-query';

/** Only replay a current, server-verified identity's OWN store/register journal. */
export function useGlobalSync() {
 const {api,accountId,organizationId,workspace,status,offlineSession,mode}=useSession();
 const toast=useToast(),qc=useQueryClient();
 const browserOnline=useConnectivity(s=>s.browserOnline);
 const online=useConnectivity(s=>s.browserOnline&&s.serviceReachable);
 const running=useRef(false);
 const scope:Required<Scope>|null=workspace.storeId&&workspace.registerId?{
  accountId,organizationId,storeId:workspace.storeId,registerId:workspace.registerId
 }:null;
 useEffect(()=>{
  if(status!=='ready'||offlineSession||!scope)return;
  let cancelled=false;
  const run=async()=>{
   if(running.current||!(mode==='demo'?browserOnline:isOnline()))return;
   running.current=true;
   try {
    const rows=await listPendingSales(scope.accountId,scope.organizationId,scope.storeId,scope.registerId);
    // Conflict-only queues cannot replay, so skip repeated auth checks.
    if(cancelled||!rows.some(r=>r.status==='provisional'||
     r.status==='unconfirmed'||r.status==='syncing'))return;
    if(mode==='live'){
     // Revalidate cookies and tenant before any REAL money-writing replay.
     const verified=await api.me();
     if(cancelled||verified.user.id!==scope.accountId||
      verified.organization?.id!==scope.organizationId)return;
    }else if(mode==='demo'){
     // Demo queue is an isolated local simulation; never treat it as a real sale.
     if(scope.accountId!=='demo')return;
    }else return;
    const results=await syncAllPending(api,scope);
    if(cancelled)return;
    const completed=results.filter(r=>r.outcome==='confirmed').length;
    const conflicts=results.filter(r=>r.outcome==='conflict').length;
    if(completed){
     toast.show(`${completed} recovered sale${completed===1?'':'s'} confirmed by the server.`);
     void qc.invalidateQueries({queryKey:['orders']});
     void qc.invalidateQueries({queryKey:['inventory']});
     void qc.invalidateQueries({queryKey:['report']});
    }
    if(conflicts)toast.show(`${conflicts} sale${conflicts===1?' requires':'s require'} manager review in the recovery queue.`,'danger');
    if(results.some(r=>r.outcome==='still_pending'&&r.error.kind==='offline'))
     useConnectivity.getState().reportReachability(false);
   }catch {
    // Failed authentication/reachability must never be treated as permission
    // to replay under the previous cached identity.
   }finally{running.current=false;}
  };
  void run();
  // Check local eligibility promptly after reconnection. The journal's
  // persisted backoff and atomic lease still bound all checkout HTTP retries.
  const timer=window.setInterval(()=>void run(),5000);
  return()=>{cancelled=true;window.clearInterval(timer);};
  // The selected register is a mandatory scope boundary.
 },[api,scope?.accountId,scope?.organizationId,scope?.storeId,scope?.registerId,
  status,offlineSession,mode,browserOnline,online,toast,qc]);
}

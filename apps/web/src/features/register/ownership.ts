import { useEffect, useState } from 'react';

type Status = 'pending'|'owned'|'busy'|'unsupported'|'error';
/** Browser-managed exclusive ownership of the local draft. No stealing or expiry while a tab is suspended.
 * This is not a distributed register lease. Server checkout and journal idempotency remain authoritative. */
export function useRegisterOwnership(key: string|null) {
  const [attempt,setAttempt]=useState(0);
  const [state,setState]=useState<{key:string|null;attempt:number;status:Status}>({key:null,attempt:-1,status:'pending'});
  useEffect(()=>{
    if(!key)return;
    let live=true;
    const update=(status:Status)=>{if(live)setState({key,attempt,status});};
    if(!navigator.locks?.request){update('unsupported');return;}
    let release!:()=>void;
    const hold=new Promise<void>(resolve=>{release=resolve;});
    void navigator.locks.request('storefront-register-draft:'+key,{mode:'exclusive',ifAvailable:true},async lock=>{
      if(!live)return;
      if(!lock){update('busy');return;}
      update('owned');await hold;
    }).catch(()=>update('error'));
    return ()=>{live=false;release();};
  },[key,attempt]);
  const status:Status=state.key===key&&state.attempt===attempt?state.status:'pending';
  return {status,retry:()=>setAttempt(a=>a+1)};
}

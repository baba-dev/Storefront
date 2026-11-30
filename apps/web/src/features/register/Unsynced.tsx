import {useEffect,useState} from 'react';
import {CloudOff,RefreshCw,Undo2,ShieldCheck,History} from 'lucide-react';
import {Banner,Button,Dialog,Field,Select,StatusBadge,Textarea,useToast} from '@storefront/ui';
import {listPendingSales,listSaleHistory,matchesSaleScope,resolvePendingConflict,
 useLiveQuery,type PendingSaleRecord,type Scope} from '../../lib/offline-db';
import {retryPendingSale,type SaleSummary} from '../../state/sales-queue';
import {offlineRecoveryApi,type OfflineRecoveryReview} from '../../api/live';
import {useSession} from '../../state/session';
import {useMoney} from '../../components/useMoney';
import {useConnectivity} from '../../state/connectivity';
import {describeError} from '../../lib/errors';
import type {CheckoutBody,Receipt} from '../../api';
import type {Sellable} from './catalog';
import {useCart} from '../../state/cart';

const label=(r:PendingSaleRecord)=>r.status==='conflict'?'Rejected · manager review required':
 r.status==='provisional'?'Provisional cash · NOT recorded by server':
 r.status==='syncing'?'Reconciling · awaiting server':'Outcome unconfirmed · may already be recorded';
const tone=(r:PendingSaleRecord):'danger'|'warn'=>r.status==='conflict'?'danger':'warn';
const choices:{id:OfflineRecoveryReview['resolution'];label:string}[]=[
 {id:'cash_refunded',label:'Cash returned to customer'},
 {id:'cash_not_taken',label:'Customer never paid'},
 {id:'handled_in_another_order',label:'Completed in another verified order'}
];

export function UnsyncedSales({catalog,scope,onReceipt}:{
 catalog:Sellable[];scope:Required<Scope>;onReceipt:(r:Receipt)=>void
}){
 const {api,me,can,offlineSession,mode}=useSession();
 const {fmt}=useMoney(),toast=useToast(),cart=useCart();
 const browserOnline=useConnectivity(s=>s.browserOnline);
 const serviceOnline=useConnectivity(s=>s.browserOnline&&s.serviceReachable);
 const online=mode==='demo'?browserOnline:serviceOnline;
 const all=useLiveQuery(()=>listPendingSales(scope.accountId,scope.organizationId,
  scope.storeId,scope.registerId),[scope.accountId,scope.organizationId,scope.storeId,scope.registerId],[] as PendingSaleRecord[]);
 const allHistory=useLiveQuery(()=>listSaleHistory(scope),
  [scope.accountId,scope.organizationId,scope.storeId,scope.registerId],[] as PendingSaleRecord[]);
 // A liveQuery value from a previous screen must never flash on another tenant/register.
 const rows=all.filter(r=>matchesSaleScope(r,scope));
 const history=allHistory.filter(r=>matchesSaleScope(r,scope));
 const [open,setOpen]=useState(false),[busyKey,setBusyKey]=useState<string|null>(null);
 const [review,setReview]=useState<PendingSaleRecord|null>(null);
 const [resolution,setResolution]=useState<OfflineRecoveryReview['resolution']>('cash_refunded');
 const [note,setNote]=useState(''),[relatedOrder,setRelatedOrder]=useState('');
 const [historyOpen,setHistoryOpen]=useState(false);
 // Automatic reconciliation may complete while the recovery sheet is open.
 // Never leave an empty recovery backdrop blocking a newly confirmed receipt.
 useEffect(()=>{if(rows.length===0)setOpen(false);},[rows.length]);
 if(rows.length===0&&history.length===0)return null;
 const conflicts=rows.filter(r=>r.status==='conflict').length;
 const verify=async()=>{
  if(!online||offlineSession)return false;
  if(mode==='demo')return scope.accountId==='demo'; // isolated local simulation only
  if(mode!=='live')return false;
  const identity=await api.me();
  return identity.user.id===scope.accountId&&identity.organization?.id===scope.organizationId;
 };
 const retry=async(rec:PendingSaleRecord)=>{
  if(!matchesSaleScope(rec,scope))return;
  setBusyKey(rec.key);
  try{
   if(!await verify()){toast.show('Sign in and reconnect to this business before replaying saved payments.','danger');return;}
   const res=await retryPendingSale(api,rec,scope,true);
   if(res.outcome==='confirmed'){
    toast.show('Server confirmed this saved payment.');
    setOpen(false); // never stack a receipt dialog beneath the recovery dialog
    onReceipt(res.receipt);
   }
   else if(res.outcome==='busy')toast.show('Another tab is checking this payment.');
   else toast.show(res.error.message,'danger');
  }catch(e){toast.show(describeError(e).message,'danger');}
  finally{setBusyKey(null);}
 };
 const returnToCart=(rec:PendingSaleRecord)=>{
  if(!matchesSaleScope(rec,scope)||rec.status!=='conflict')return;
  const body=JSON.parse(rec.bodyJson) as CheckoutBody;
  for(const line of body.lines){
   const item=catalog.find(c=>c.variantId===line.variantId);
   if(item)cart.add({variantId:item.variantId,name:item.name,sku:item.sku,
    unitPriceMinor:item.priceMinor,taxRateBps:item.taxRateBps,taxMode:item.taxMode,
    trackStock:item.trackStock},line.quantity);
  }
  toast.show('Items added for review. The rejected sale and any external payment liability remain in the queue.');
 };
 const completeReview=async()=>{
  if(!review||!matchesSaleScope(review,scope)||!can('sales:refund')||
   (JSON.parse(review.summaryJson) as SaleSummary).method!=='cash'||
   note.trim().length<12||!me)return;
  setBusyKey(review.key);
  try{
   if(!await verify())throw Error('Manager must be signed in online.');
   await offlineRecoveryApi.review({
    idempotencyKey:review.idempotencyKey,storeId:review.storeId,
    registerSessionId:(JSON.parse(review.bodyJson) as CheckoutBody).registerSessionId,
    resolution,note:note.trim(),
    ...(resolution==='handled_in_another_order'?{orderId:relatedOrder.trim()}: {})
   });
   await resolvePendingConflict(review.key,scope,me.user.id,
    resolution+': '+note.trim()+(relatedOrder?' · '+relatedOrder:''));
   toast.show('Manager decision recorded in the server audit log.');
   setReview(null);setNote('');setRelatedOrder('');
  }catch(e){toast.show(describeError(e).message,'danger');}
  finally{setBusyKey(null);}
 };
 return (
  <>
   {rows.length>0?<Banner tone={conflicts?'danger':'warn'}
    title={rows.length+' unsynced sale'+(rows.length===1?'':'s')+
     (conflicts?' · '+conflicts+' need review':'')}
    actions={<Button size="sm" variant="secondary" icon={<CloudOff size={16} aria-hidden/>}
     onClick={()=>setOpen(true)}>Review recovery queue</Button>}>
    {online?'Storefront will retry safely after verification. None of these are confirmed receipts.':
     'Pending payments are stored on this device. Offline cash is provisional and stock is NOT reserved.'}
   </Banner>:null}
   {history.length>0?<Button size="sm" variant="ghost" icon={<History size={16} aria-hidden/>}
    onClick={()=>setHistoryOpen(true)}>Recovered sales history ({history.length})</Button>:null}
   <Dialog wide open={open} onClose={()=>setOpen(false)} title="Offline payment recovery"
    description="Saved payments remain unsettled until server confirmation or an appropriate manager reconciliation.">
    <ul className="list" data-testid="unsynced-list">
     {rows.map(r=>{
      const s=JSON.parse(r.summaryJson) as SaleSummary;
      return <li key={r.key} style={{alignItems:'flex-start',flexWrap:'wrap'}}>
       <div className="stack" style={{gap:4,flex:1,minWidth:220}}>
        <StatusBadge tone={tone(r)}>{label(r)}</StatusBadge>
        <strong className="mono">{fmt(s.estimatedTotalMinor)} <span className="muted" style={{fontWeight:400}}>
         (original estimate) · {s.itemCount} items · {s.method}</span></strong>
        <small>{s.lines.map(l=>l.quantity+'× '+l.name).join(', ')}</small>
        {r.errorMessage?<small className="sf-error-text">{r.errorMessage}</small>:null}
        {r.status==='conflict'&&s.method!=='cash'?<small className="sf-error-text">
         External card/UPI settlement must be verified on the original terminal/provider. This cash-only review cannot refund or settle it.
        </small>:null}
        <small>Reference {r.idempotencyKey.slice(0,8)} · attempts {r.attempts}
         {r.nextRetryAt&&r.nextRetryAt>Date.now()?' · backoff active':''}</small>
       </div>
       <div className="row">
        {r.status!=='conflict'?<Button size="sm" variant="secondary"
         icon={<RefreshCw size={16} aria-hidden/>} disabled={!online||offlineSession}
         loading={busyKey===r.key} onClick={()=>void retry(r)}>Retry original request</Button>:null}
        {r.status==='conflict'?<>
         <Button size="sm" variant="secondary" icon={<Undo2 size={16} aria-hidden/>}
          onClick={()=>returnToCart(r)}>Rebuild cart for review</Button>
         {can('sales:refund')&&s.method==='cash'?<Button size="sm" icon={<ShieldCheck size={16} aria-hidden/>}
          disabled={!online||offlineSession}
          onClick={()=>{setReview(r);setNote('');setRelatedOrder('');setResolution('cash_refunded');}}>
           Manager resolution
         </Button>:null}
        </>:null}
       </div>
      </li>;
     })}
    </ul>
    {conflicts>0&&!can('sales:refund')?<Banner tone="warn" title="Manager assistance required">
     A manager must reconcile the actual payment. Cash-only conflicts can be audited here; external card/UPI payments require verification with their provider.
     Cashiers cannot silently delete rejected transactions.
    </Banner>:null}
   </Dialog>
   <Dialog open={review!==null} title="Audit and resolve rejected cash sale"
    onClose={()=>setReview(null)}
    footer={<><Button variant="secondary" onClick={()=>setReview(null)}>Cancel</Button>
     <Button disabled={busyKey!==null||note.trim().length<12||
      (resolution==='handled_in_another_order'&&!relatedOrder.trim())}
      onClick={()=>void completeReview()}>Record manager decision</Button></>}>
    <div className="stack">
     <Banner tone="warn" title="Verify the actual cash and stock first">
      This records an audit decision only. It does not create an order, refund a card, move stock, or update shift cash. Make any required cash adjustment separately.
     </Banner>
     <Field label="Settlement outcome">
      <Select value={resolution} onChange={e=>setResolution(e.target.value as OfflineRecoveryReview['resolution'])}>
       {choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
      </Select>
     </Field>
     {resolution==='handled_in_another_order'?<Field label="Verified replacement order ID" required>
      <Textarea value={relatedOrder} onChange={e=>setRelatedOrder(e.target.value)}/>
     </Field>:null}
     <Field label="What happened and how was it resolved?" required>
      <Textarea value={note} onChange={e=>setNote(e.target.value)}
       placeholder="Explain the cash returned, cancelled transaction or verified order."/>
     </Field>
    </div>
   </Dialog>
   <Dialog open={historyOpen} onClose={()=>setHistoryOpen(false)}
    title="Local recovery history">
    <ul className="list">
     {history.map(r=><li key={r.key} className="stack">
      <StatusBadge tone={r.status==='confirmed'?'success':'neutral'}>
       {r.status==='confirmed'?'Server confirmed':'Manager resolved'}
      </StatusBadge>
      <span>Reference {r.idempotencyKey.slice(0,8)}
       {r.confirmedOrderNumber?' · Order '+r.confirmedOrderNumber:''}</span>
      {r.resolutionNote?<small>{r.resolutionNote}</small>:null}
     </li>)}
    </ul>
   </Dialog>
  </>
 );
}

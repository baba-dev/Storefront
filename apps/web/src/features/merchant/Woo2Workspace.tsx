import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {AlertTriangle,Check,Clock,Package,RefreshCw,ShieldCheck} from 'lucide-react';
import {Banner,Button,DataGrid,Dialog,Field,Input,Panel,Select,StatusBadge,Textarea,useToast} from '@storefront/ui';
import {woo2Api,type Woo2Mapping,type Woo2Conflict,type Woo2DeadLetter,type Woo2OnlineOrder,type Woo2Job,type Woo2SyncRun} from '../../api/live';
import type {WooStatus} from '../../api';
import {useSession} from '../../state/session';
import {describeError} from '../../lib/errors';
import {formatDateTime} from '../../lib/format';

const stamp=(seconds:number)=>formatDateTime(new Date(seconds*1000).toISOString());
const tone=(s:string):'success'|'warn'|'danger'|'neutral'=>(
 s==='approved'||s==='done'||s==='active'?'success':
 s==='pending'||s==='retry'||s==='paused'?'warn':
 s==='dead'||s==='quarantined'||s==='conflict'?'danger':'neutral'
);
const money=(minor:number|null,currency:string)=>{
 if(minor===null)return 'Unavailable';
 const digits=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits??2;
 return new Intl.NumberFormat('en',{style:'currency',currency}).format(minor/(10**digits));
};
export function Woo2Workspace({status}:{status:WooStatus}){
 const {me,api,mode,can}=useSession(),toast=useToast(),qc=useQueryClient();
 const enabled=mode==='live'&&status.connected&&can('integrations:manage');
 const [storeId,setStoreId]=useState(status.fulfillmentStoreId??'');
 const [mappingChoices,setMappingChoices]=useState<Record<string,string>>({});
 const [busy,setBusy]=useState(false);
 const [resolveConflict,setResolveConflict]=useState<Woo2Conflict|null>(null);
 const [remap,setRemap]=useState<Woo2Mapping|null>(null);
 const [remapChoice,setRemapChoice]=useState('');
 const [remapReason,setRemapReason]=useState('');
 const [resolution,setResolution]=useState('');
 const [retry,setRetry]=useState<Woo2DeadLetter|null>(null);
 const [rotation,setRotation]=useState<{webhookEndpoint:string;webhookSecret:string}|null>(null);
 const [selectedOrder,setSelectedOrder]=useState<string|null>(null);
 const [restockByLine,setRestockByLine]=useState<Record<string,string>>({});
 useEffect(()=>setStoreId(status.fulfillmentStoreId??''),[status.fulfillmentStoreId]);
 const mappings=useQuery({queryKey:['woo2','mappings'],queryFn:woo2Api.mappings,enabled});
 const conflicts=useQuery({queryKey:['woo2','conflicts'],queryFn:woo2Api.conflicts,enabled});
 const diagnostics=useQuery({queryKey:['woo2','diagnostics'],queryFn:woo2Api.diagnostics,enabled,refetchInterval:30000});
 const dead=useQuery({queryKey:['woo2','dead'],queryFn:woo2Api.deadLetters,enabled});
 const jobs=useQuery({queryKey:['woo2','jobs'],queryFn:woo2Api.jobs,enabled});
 const syncRuns=useQuery({queryKey:['woo2','sync-runs'],queryFn:woo2Api.syncRuns,enabled});
 const orders=useQuery({queryKey:['woo2','orders'],queryFn:woo2Api.orders,enabled});
 const lines=useQuery({queryKey:['woo2','order-lines',selectedOrder],queryFn:()=>woo2Api.lines(selectedOrder!),
  enabled:enabled&&selectedOrder!==null});
 const local=useQuery({queryKey:['woo2','products'],queryFn:()=>api.listAllProducts(),
  enabled:enabled});
 const variants=(local.data??[]).flatMap(p=>p.variants.map(v=>({
  id:v.id,label:p.name+' / '+v.name+(v.sku?' · '+v.sku:'')
 })));
 const refresh=async()=>{
  await Promise.all([
   qc.invalidateQueries({queryKey:['woo2']}),qc.invalidateQueries({queryKey:['woo','status']}),
   qc.invalidateQueries({queryKey:['woo','events']})
  ]);
 };
 const perform=(label:string,job:()=>Promise<unknown>)=>{
  if(busy)return;setBusy(true);
  void job().then(async()=>{toast.show(label);await refresh();})
  .catch(e=>toast.show(describeError(e).message,'danger')).finally(()=>setBusy(false));
 };
 if(!enabled)return (
  <Panel title="WooCommerce 2.0 control centre">
   <p className="muted">This is available to authorized owners and managers in live mode. Demo mode never contacts a real WooCommerce store.</p>
  </Panel>
 );
 return (
  <div className="stack">
   <Panel title="Synchronization control" description="D1-backed jobs and explicit operator activation. No stock updates occur while paused."
    actions={<StatusBadge tone={tone(status.syncState??'paused')}>{status.syncState??'paused'}</StatusBadge>}>
    <div className="stack">
     {status.syncState!=='active'?<Banner tone="warn" title="Review before activation">
      Import and approve variation mappings, choose the fulfillment store, then activate. WooCommerce owns product details; Storefront owns physical stock.
     </Banner>:null}
     {status.lastErrorCode?<Banner tone="danger" title="Connection attention required">{status.lastErrorCode}</Banner>:null}
     <div className="sf-form-grid">
      <Field label="Default fulfillment store">
       <Select value={storeId} disabled={busy||status.syncState==='active'}
        onChange={e=>setStoreId(e.target.value)}>
        <option value="">Choose a store</option>
        {(me?.stores??[]).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
       </Select>
      </Field>
      <div className="stack" style={{justifyContent:'end'}}>
       <Button size="sm" variant="secondary" disabled={busy||status.syncState==='active'}
        onClick={()=>perform('Fulfillment location saved',()=>woo2Api.setStore(storeId||null))}>
        Save fulfillment location
       </Button>
      </div>
     </div>
     <div className="row" style={{flexWrap:'wrap'}}>
      <Button size="sm" variant="secondary" icon={<RefreshCw size={16} aria-hidden/>} disabled={busy}
       onClick={()=>perform('Product discovery queued',()=>api.wooSync())}>Discover products</Button>
      {status.syncState==='paused'?<Button size="sm" variant="secondary" disabled={busy}
       onClick={()=>{
        setBusy(true);
        void woo2Api.rotateSecret().then(value=>{setRotation(value);toast.show('Webhook secret rotated; update WooCommerce now');})
         .catch(e=>toast.show(describeError(e).message,'danger')).finally(()=>setBusy(false));
       }}>Rotate webhook secret</Button>:null}
      {status.syncState==='active'?<>
       <Button size="sm" variant="secondary" disabled={busy}
        onClick={()=>perform('Order reconciliation queued',()=>woo2Api.reconcile())}>Reconcile orders and catalog</Button>
       <Button size="sm" variant="secondary" disabled={busy}
        onClick={()=>perform('Stock synchronization queued',()=>woo2Api.pushStock())}>Push absolute stock</Button>
       <Button size="sm" variant="danger-quiet" disabled={busy}
        onClick={()=>perform('WooCommerce synchronization paused',()=>woo2Api.pause())}>Pause</Button>
      </>:<Button size="sm" icon={<ShieldCheck size={16} aria-hidden/>}
       disabled={busy||!storeId||(status.pendingMappings??0)>0}
       onClick={()=>perform('WooCommerce synchronization activated',()=>woo2Api.resume())}>Activate reviewed mappings</Button>}
     </div>
    </div>
   </Panel>

   <Panel title="Variation mapping review"
    description="Review every WooCommerce variation separately. Matching by parent product or ambiguous SKU is never automatic."
    actions={<StatusBadge tone="info">{mappings.data?.filter(m=>m.state==='pending').length??0} pending</StatusBadge>} flush>
    {mappings.isError?<p className="muted" style={{padding:16}}>Unable to load mappings: {describeError(mappings.error).message}</p>:
     <DataGrid<Woo2Mapping> caption="WooCommerce variation mappings" rows={mappings.data??[]}
      loading={mappings.isPending} rowKey={m=>m.id} emptyTitle="No products discovered"
      emptyBody="Choose Discover products to import variation candidates for review."
      columns={[
       {key:'item',header:'Woo product / variation',render:m=><>
        <strong className="cell-strong">{m.remoteName}</strong>
        <span className="cell-sub">#{m.remoteProductId}{m.remoteVariationId?' · Variation #'+m.remoteVariationId:' · Simple product'}</span>
       </>},
       {key:'sku',header:'SKU and price',render:m=><>
        <span>{m.sku??'—'}</span><span className="cell-sub">{money(m.remotePriceMinor,me?.organization?.currency??'INR')}</span>
       </>},
       {key:'state',header:'Status',render:m=><StatusBadge tone={tone(m.state)}>{m.state}</StatusBadge>},
       {key:'map',header:'Local variant',render:m=>m.state==='approved'?
        <span className="cell-sub">Linked · {variants.find(v=>v.id===m.localVariantId)?.label??m.localVariantId}</span>:
        <Select aria-label={'Local variant for '+m.remoteName} value={mappingChoices[m.id]??m.localVariantId??''}
         disabled={busy||status.syncState==='active'}
         onChange={e=>setMappingChoices(p=>({...p,[m.id]:e.target.value}))}
         style={{minWidth:150}}>
         <option value="">Create new variant</option>
         {variants.map(v=><option key={v.id} value={v.id}>{v.label}</option>)}
        </Select>},
       {key:'action',header:'Review',align:'right',render:m=>m.state==='approved'?
        <Button size="sm" variant="secondary" disabled={busy||status.syncState==='active'}
         onClick={()=>{setRemap(m);setRemapChoice(m.localVariantId??'');setRemapReason('');}}>Remap</Button>:
        <Button size="sm" disabled={busy||status.syncState==='active'||m.state==='archived'||m.remotePriceMinor===null}
         onClick={()=>perform('Variation mapping approved',()=>woo2Api.approve(m.id,{
          localVariantId:mappingChoices[m.id]||m.localVariantId||undefined
         }))}>Approve</Button>}
      ]}/>}
   </Panel>

   <Panel title="Conflicts requiring review" description="Acknowledge only after correcting the underlying mapping, store or physical-return issue."
    actions={<StatusBadge tone={(conflicts.data?.length??0)>0?'danger':'success'}>{conflicts.data?.length??0} open</StatusBadge>} flush>
    <DataGrid<Woo2Conflict> caption="WooCommerce exceptions" rows={conflicts.data??[]}
     loading={conflicts.isPending} rowKey={c=>c.id} emptyTitle="No unresolved conflicts"
     columns={[
      {key:'reason',header:'Reason',render:c=><><strong>{c.code}</strong>
       <span className="cell-sub">{c.remoteOrderId?'Order #'+c.remoteOrderId:c.mappingId?'Mapping requires review':'Connection event'}</span></>},
      {key:'date',header:'Detected',render:c=>stamp(c.createdAt)},
      {key:'action',header:'Resolve',align:'right',render:c=><Button size="sm" variant="secondary"
       disabled={busy} onClick={()=>{setResolveConflict(c);setResolution('');}}>Review</Button>}
     ]}/>
   </Panel>

   <Panel title="Online order stock effects" description="Woo payments are not cashier-verified POS payments. Stock effects are tracked by remote order line." flush>
    <DataGrid<Woo2OnlineOrder> caption="Woo online orders" rows={orders.data??[]}
     loading={orders.isPending} rowKey={o=>o.id} emptyTitle="No imported WooCommerce orders"
     columns={[
      {key:'number',header:'Woo order',render:o=><strong>#{o.externalOrderId}</strong>},
      {key:'status',header:'Remote status',render:o=><StatusBadge tone="info">{o.status}</StatusBadge>},
      {key:'stock',header:'Physical stock',render:o=><StatusBadge tone={tone(o.stockState)}>{o.stockState}</StatusBadge>},
      {key:'amount',header:'Total',render:o=>money(o.totalMinor,o.currency)},
      {key:'action',header:'Details',align:'right',render:o=><Button size="sm" variant="secondary"
       onClick={()=>setSelectedOrder(o.externalOrderId)}>Inspect lines</Button>}
     ]}/>
   </Panel>

   <Panel title="Synchronization diagnostics" description="D1 is the durable source. Queued, retrying and dead-letter states are not successful synchronizations.">
    <div className="grid-3">
     {(['inbox','jobs','outbox'] as const).map(k=><div key={k} className="stack">
      <strong style={{textTransform:'capitalize'}}>{k}</strong>
      {(diagnostics.data?.[k]??[]).map(x=><div className="row" key={x.state} style={{justifyContent:'space-between'}}>
       <StatusBadge tone={tone(x.state)}>{x.state}</StatusBadge><strong>{x.count}</strong>
      </div>)}
      {(diagnostics.data?.[k]??[]).length===0?<span className="muted">No queued work</span>:null}
     </div>)}
    </div>
   </Panel>
   <Panel title="Pending and retrying jobs" description="Every job remains in D1 until it completes or is reviewed as a dead letter." flush>
    <DataGrid<Woo2Job> caption="WooCommerce job status" rows={jobs.data??[]}
     loading={jobs.isPending} rowKey={j=>j.id} emptyTitle="No scheduled jobs"
     columns={[
      {key:'kind',header:'Operation',render:j=><><strong>{j.kind}</strong>
       <span className="cell-sub">{j.targetId??'All records'}</span></>},
      {key:'state',header:'Status',render:j=><StatusBadge tone={tone(j.state)}>{j.state}</StatusBadge>},
      {key:'attempts',header:'Attempts',render:j=>j.attempts},
      {key:'error',header:'Last error',render:j=>j.lastError??'—'},
      {key:'action',header:'Recovery',align:'right',render:j=>j.state==='retry'?
       <Button size="sm" variant="secondary" disabled={busy||status.syncState!=='active'}
        onClick={()=>perform('Retry requested',()=>woo2Api.retryJob(j.id))}>Retry now</Button>:null}
     ]}/>
   </Panel>
   <Panel title="Reconciliation history" description="Recorded product and order discovery batches, including source paging." flush>
    <DataGrid<Woo2SyncRun> caption="WooCommerce synchronization history"
     rows={syncRuns.data??[]} loading={syncRuns.isPending} rowKey={r=>r.id}
     emptyTitle="No reconciliation runs recorded"
     columns={[
      {key:'kind',header:'Run',render:r=>r.kind},
      {key:'cursor',header:'Page',render:r=>r.cursor??'—'},
      {key:'scanned',header:'Scanned',render:r=>r.scanned},
      {key:'updated',header:'Queued',render:r=>r.updated},
      {key:'at',header:'When',render:r=>stamp(r.startedAt)}
     ]}/>
   </Panel>
   <Panel title="Dead-letter recovery" description="Failures remain durable after Queue retention expires. Review the reason before redriving." flush>
    <DataGrid<Woo2DeadLetter> caption="Dead letter events" rows={dead.data??[]}
     loading={dead.isPending} rowKey={d=>d.id} emptyTitle="No dead-letter jobs"
     columns={[
      {key:'type',header:'Source',render:d=>d.sourceKind},
      {key:'error',header:'Error code',render:d=><strong>{d.errorCode}</strong>},
      {key:'attempts',header:'Attempts',render:d=>d.attempts},
      {key:'action',header:'Action',align:'right',render:d=><Button size="sm"
       variant="secondary" onClick={()=>setRetry(d)}>Review retry</Button>}
     ]}/>
   </Panel>

   <Dialog open={rotation!==null} onClose={()=>setRotation(null)}
    title="New WooCommerce webhook secret"
    footer={<Button onClick={()=>setRotation(null)}>I updated WooCommerce</Button>}>
    <div className="stack">
     <Banner tone="warn" title="New signing secret — visible once">
      Update the webhook signing secret in WooCommerce now. The previous secret
      has been invalidated; delivery retries are expected until WooCommerce uses the new secret.
     </Banner>
     <Field label="Delivery URL"><Input readOnly value={rotation?.webhookEndpoint??''}/></Field>
     <Field label="New webhook secret"><Input readOnly value={rotation?.webhookSecret??''}/></Field>
    </div>
   </Dialog>
   <Dialog open={remap!==null} onClose={()=>setRemap(null)}
    title="Review variation remapping" footer={<>
     <Button variant="secondary" onClick={()=>setRemap(null)}>Cancel</Button>
     <Button disabled={busy||!remapChoice||remapReason.trim().length<3}
      onClick={()=>{
       if(!remap)return;const id=remap.id;
       perform('Variation safely remapped',()=>woo2Api.remap(id,remapChoice,remapReason.trim()));
       setRemap(null);
      }}>Confirm remap</Button>
    </>}>
    <div className="stack">
     <Banner tone="warn" title="Protect previous sales and stock">
      Remapping is blocked when this variation has any recorded physical stock effects.
      Pause synchronization before changing approved product identity.
     </Banner>
     <Field label="Target local variant" required>
      <Select value={remapChoice} onChange={e=>setRemapChoice(e.target.value)}>
       <option value="">Select a variant</option>
       {variants.map(v=><option key={v.id} value={v.id}>{v.label}</option>)}
      </Select>
     </Field>
     <Field label="Reason for remapping" required>
      <Textarea value={remapReason} onChange={e=>setRemapReason(e.target.value)}
       placeholder="Why is this variation linked to the new product?" />
     </Field>
    </div>
   </Dialog>
   <Dialog open={resolveConflict!==null} onClose={()=>setResolveConflict(null)}
    title="Resolve WooCommerce conflict" footer={<>
     <Button variant="secondary" onClick={()=>setResolveConflict(null)}>Cancel</Button>
     <Button disabled={busy||resolution.trim().length<3} onClick={()=>{
      if(!resolveConflict)return;
      const id=resolveConflict.id;
      perform('Conflict reviewed; reconciliation queued',()=>woo2Api.resolve(id,resolution.trim()));
      setResolveConflict(null);
     }}>Confirm resolution</Button>
    </>}>
    <div className="stack"><Banner tone="warn" title={resolveConflict?.code??'Conflict'}>
     Correct the underlying issue before confirming. This action does not itself create stock or remap a product.
    </Banner>
     <Field label="Resolution note" required>
      <Textarea value={resolution} onChange={e=>setResolution(e.target.value)} />
     </Field>
    </div>
   </Dialog>
   <Dialog open={retry!==null} onClose={()=>setRetry(null)} title="Redrive failed synchronization"
    footer={<>
     <Button variant="secondary" onClick={()=>setRetry(null)}>Cancel</Button>
     <Button disabled={busy} onClick={()=>{
      if(!retry)return;const id=retry.id;setRetry(null);
      perform('Dead-letter job requeued',()=>woo2Api.redrive(id));
     }}>Retry reviewed job</Button>
    </>}>
    <p>Only retry after fixing {retry?.errorCode??'the failure'}. Duplicate processing will remain guarded by D1.</p>
   </Dialog>
   <Dialog open={selectedOrder!==null} onClose={()=>setSelectedOrder(null)}
    title={'WooCommerce order #'+(selectedOrder??'')}
    footer={<Button variant="secondary" onClick={()=>setSelectedOrder(null)}>Close</Button>}>
    <div className="stack">
     <Banner tone="warn" title="Physical stock review">
      Woo refunds do not prove items were physically returned. Approve a restock quantity only after verifying the goods.
     </Banner>
     {lines.isPending?<span className="muted">Loading order lines…</span>:null}
     {lines.data?.map(l=><div className="stack" key={l.remoteLineId} style={{borderBottom:'1px solid var(--sf-border)',paddingBottom:12}}>
      <strong>Line #{l.remoteLineId} · Variation #{l.variationId}</strong>
      <span className="muted">Ordered {l.orderedQuantity} · Refunded {l.refundedQuantity} · Stock currently allocated {l.appliedQuantity} · Total physical deductions {l.grossAppliedQuantity} · Approved for restock {l.restockApprovedQuantity}</span>
      <div className="row" style={{alignItems:'end'}}>
       <Field label="Total approved restock quantity">
        <Input inputMode="numeric" value={restockByLine[l.remoteLineId]??String(l.restockApprovedQuantity)}
         onChange={e=>setRestockByLine(p=>({...p,[l.remoteLineId]:e.target.value}))}/>
       </Field>
       <Button size="sm" disabled={busy||!selectedOrder||!Number.isInteger(Number(restockByLine[l.remoteLineId]??l.restockApprovedQuantity))}
        onClick={()=>{
         if(!selectedOrder)return;
         perform('Restock decision recorded',()=>woo2Api.restock(selectedOrder,l.remoteLineId,
          Number(restockByLine[l.remoteLineId]??l.restockApprovedQuantity)));
        }}>Approve</Button>
      </div>
     </div>)}
    </div>
   </Dialog>
  </div>
 );
}

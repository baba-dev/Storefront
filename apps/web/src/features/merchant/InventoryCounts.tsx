import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, Plus, Search } from 'lucide-react';
import { Banner, Button, Checkbox, DataGrid, Dialog, EmptyState, Field, Input, Panel, SearchInput, Select, StatusBadge, Textarea, useAnnounce, useToast } from '@storefront/ui';
import type { InventoryCount } from '../../api';
import { useSession } from '../../state/session';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';
import { countScan } from './scan-actions';

type CountItem = { variantId: string; name: string; sku: string; onHand: number };

const tone = (status:InventoryCount['status']) => status==='approved'?'success':status==='submitted'?'warn':status==='rejected'?'danger':'neutral';

export function InventoryCounts({storeId,items}:{storeId:string;items:CountItem[]}){
  const {api,can,me}=useSession();
  const qc=useQueryClient(),toast=useToast();
  const list=useQuery({queryKey:['inventory-counts',storeId],queryFn:()=>api.listInventoryCounts(storeId)});
  const [selected,setSelected]=useState<string|null>(null);
  const detail=useQuery({queryKey:['inventory-count',selected],enabled:!!selected,queryFn:()=>api.getInventoryCount(selected!)});
  const [creating,setCreating]=useState(false),[name,setName]=useState(''),[kind,setKind]=useState<'cycle'|'full'>('cycle');
  const [picked,setPicked]=useState<Set<string>>(new Set()),[search,setSearch]=useState('');
  const [values,setValues]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const [rejecting,setRejecting]=useState(false),[rejectNote,setRejectNote]=useState('');
  const canApprove=me?.role==='owner'||me?.role==='manager';
  const announce=useAnnounce(),valuesRef=useRef(values);valuesRef.current=values;
  const scanLine=useResolveScan({onHit:(hit)=>{
    const d=detail.data;if(!d?.lines||d.status!=='draft')return;
    const r=countScan(d.lines,valuesRef.current,hit.variant.id);
    if(r.kind==='not-in-count'){toast.show(hit.product.name+' is not part of this count.','danger');announce(hit.product.name+' is not part of this count.',true);return;}
    if(r.kind==='weighed'){toast.show(hit.product.name+' is sold by weight. Type the measured quantity.','danger');announce('Type the measured quantity.',true);return;}
    setValues(r.values);
    const now=r.values[r.variantId]!;announce(hit.product.name+' counted '+now+'.');
    toast.show(hit.product.name+' counted: '+now,undefined,{action:{label:'Undo',onClick:()=>setValues(old=>{const n={...old};if(r.previous===undefined)delete n[r.variantId];else n[r.variantId]=r.previous;return n;})}});
  }});
  useScanHandler({enabled:!!selected&&detail.data?.status==='draft'&&!rejecting,onScan:(e)=>void scanLine(e.code)});
  useEffect(()=>{setValues(Object.fromEntries((detail.data?.lines??[]).filter(l=>l.countedQuantity!==null).map(l=>[l.variantId,String(Number(l.countedQuantity)/(l.quantityScale??1))])));},[detail.data]);
  const visible=useMemo(()=>items.filter(i=>`${i.name} ${i.sku}`.toLowerCase().includes(search.trim().toLowerCase())),[items,search]);
  const refresh=async(id?:string)=>{await Promise.all([qc.invalidateQueries({queryKey:['inventory-counts',storeId]}),qc.invalidateQueries({queryKey:['inventory-count',id??selected]}),qc.invalidateQueries({queryKey:['inventory-full']})]);};
  const create=async()=>{
    setBusy(true);setError(null);
    try{const c=await api.createInventoryCount({storeId,kind,name:name.trim(),...(kind==='cycle'?{variantIds:[...picked]}:{})});setCreating(false);setSelected(c.id);setName('');setPicked(new Set());await refresh(c.id);toast.show(`${kind==='full'?'Full':'Cycle'} count started.`);}
    catch(e){setError(describeError(e).message);}finally{setBusy(false);}
  };
  const save=async(throwOnFailure=false)=>{
    const d=detail.data;if(!d?.lines)return;
    setBusy(true);setError(null);
    try{for(const line of d.lines){const raw=values[line.variantId],scale=line.quantityScale??1,step=line.quantityStep??1,counted=Math.round(Number(raw)*scale/step)*step;if(raw!==undefined&&raw!==''&&Number.isInteger(counted)&&counted>=0&&counted!==line.countedQuantity)await api.setInventoryCountLine(d.id,line.variantId,counted);}await refresh(d.id);toast.show('Count progress saved.');}
    catch(e){setError(describeError(e).message);if(throwOnFailure)throw e;}finally{setBusy(false);}
  };
  const transition=async(action:'submit'|'approve'|'reject')=>{
    if(!detail.data)return;setBusy(true);setError(null);
    try{
      if(action==='submit'){await save(true);await api.submitInventoryCount(detail.data.id);toast.show('Count submitted for manager approval.');}
      if(action==='approve'){await api.approveInventoryCount(detail.data.id);toast.show('Discrepancies approved and posted to the stock ledger.');}
      if(action==='reject'){await api.rejectInventoryCount(detail.data.id,rejectNote.trim());setRejecting(false);toast.show('Count rejected for correction.');}
      await refresh(detail.data.id);
    }catch(e){setError(describeError(e).message);}finally{setBusy(false);}
  };

  if(!can('inventory:write')&&!(list.data?.length))return <EmptyState title="Inventory counts need inventory access">Ask a manager to start or review a count.</EmptyState>;
  if(selected)return <div className="stack">
    <Button variant="ghost" onClick={()=>{setSelected(null);setError(null);}}>← All counts</Button>
    <QueryBoundary query={detail} rows={6}>{(count)=><>
      <Panel title={count.name} description={`${count.kind==='full'?'Full':'Cycle'} count · opened ${formatDateTime(count.createdAt)}`}>
        <div className="toolbar"><StatusBadge tone={tone(count.status)}>{count.status}</StatusBadge><span className="muted">{count.lines?.length??0} items</span></div>
        {error?<Banner tone="danger" title="Count action failed">{error}</Banner>:null}
        {count.status==='submitted'?<Banner tone="warn" title="Awaiting independent approval">Stock stays unchanged until a manager approves every discrepancy. Sales or other stock changes since opening require a fresh count.</Banner>:null}
        {count.status==='approved'?<Banner tone="success" title="Posted to the inventory ledger">Approval is immutable; each discrepancy is recorded as a linked stock movement.</Banner>:null}
      </Panel>
      <Panel flush><DataGrid caption="Count lines" rows={count.lines??[]} rowKey={l=>l.variantId} columns={[
        {key:'i',header:'Item',render:l=><><span className="cell-strong">{l.productName}{l.variantName!=='Default'?` — ${l.variantName}`:''}</span><span className="cell-sub">{l.sku??'—'}</span></>},
        {key:'e',header:'Opening snapshot',align:'right',render:l=>count.status==='draft'?<span className="muted">Hidden while counting</span>:`${(l.expectedQuantity??0)/(l.quantityScale??1)}${(l.quantityScale??1)>1?` ${l.unit??''}`:''}`},
        {key:'c',header:'Counted',align:'right',render:l=>count.status==='draft'?<Input aria-label={`Counted quantity for ${l.productName}`} inputMode={(l.quantityScale??1)>1?'decimal':'numeric'} style={{width:110,textAlign:'right'}} value={values[l.variantId]??''} onChange={e=>setValues({...values,[l.variantId]:e.target.value})}/>:`${Number(l.countedQuantity)/(l.quantityScale??1)}${(l.quantityScale??1)>1?` ${l.unit??''}`:''}`},
        {key:'d',header:'Discrepancy',align:'right',render:l=>{const n=count.status==='draft'?null:l.discrepancyQuantity;return n===null?<span className="muted">Blind</span>:<strong style={{color:n===0?undefined:n<0?'var(--danger)':'var(--success)'}}>{n>0?'+':''}{n/(l.quantityScale??1)}{(l.quantityScale??1)>1?` ${l.unit??''}`:''}</strong>;}},
      ]}/></Panel>
      {count.status==='draft'?<div className="toolbar"><Button variant="secondary" loading={busy} onClick={()=>void save()}>Save progress</Button><Button loading={busy} onClick={()=>void transition('submit')}>Save & submit for approval</Button></div>:null}
      {count.status==='submitted'&&canApprove?<div className="toolbar"><Button variant="secondary" onClick={()=>setRejecting(true)}>Reject</Button><Button loading={busy} onClick={()=>void transition('approve')}>Approve & post discrepancies</Button></div>:null}
    </>}</QueryBoundary>
    <Dialog open={rejecting} onClose={()=>setRejecting(false)} title="Reject this count?" description="The submitted snapshot remains in the audit history." footer={<><Button variant="secondary" onClick={()=>setRejecting(false)}>Cancel</Button><Button variant="danger" disabled={rejectNote.trim().length<3} loading={busy} onClick={()=>void transition('reject')}>Reject count</Button></>}><Field label="Reason"><Textarea value={rejectNote} onChange={e=>setRejectNote(e.target.value)}/></Field></Dialog>
  </div>;

  return <div className="stack">
    <div className="toolbar"><div className="grow"><Banner tone="info" title="Count first, adjust after approval">Blind counting avoids confirmation bias. Submitted discrepancies require a manager or owner.</Banner></div>{can('inventory:write')?<Button icon={<Plus size={17}/>} onClick={()=>setCreating(true)}>Start count</Button>:null}</div>
    <Panel flush><QueryBoundary query={list} rows={5}>{rows=><DataGrid caption="Inventory counts" rows={rows} rowKey={r=>r.id} onRowActivate={r=>setSelected(r.id)} emptyTitle="No inventory counts" emptyBody="Start a cycle count for a shelf or a full-store count." columns={[
      {key:'n',header:'Count',render:r=><><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.kind==='full'?'Full store':'Cycle count'} · {formatDateTime(r.createdAt)}</span></>},
      {key:'p',header:'Progress',render:r=>`${r.countedCount??0}/${r.lineCount??0}`},
      {key:'d',header:'Discrepancy',align:'right',render:r=>r.status==='draft'?'Blind':r.absoluteDiscrepancy??0},
      {key:'s',header:'Status',render:r=><StatusBadge tone={tone(r.status)}>{r.status}</StatusBadge>},
    ]}/>}</QueryBoundary></Panel>
    <Dialog open={creating} onClose={()=>setCreating(false)} title="Start inventory count" description="The opening stock is snapshotted now, while counters enter a blind physical count." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setCreating(false)}>Cancel</Button><Button loading={busy} disabled={!name.trim()||(kind==='cycle'&&picked.size===0)} onClick={create}>Start count</Button></>}>
      <div className="stack">{error?<Banner tone="danger">{error}</Banner>:null}<div className="sf-form-grid"><Field label="Count name"><Input value={name} onChange={e=>setName(e.target.value)} placeholder="Front shelf · Week 49" data-autofocus/></Field><Field label="Scope"><Select value={kind} onChange={e=>setKind(e.target.value as 'cycle'|'full')}><option value="cycle">Selected items</option><option value="full">All active stock items</option></Select></Field></div>
      {kind==='cycle'?<><SearchInput icon={<Search size={17}/>} aria-label="Search count items" placeholder="Search item or SKU" value={search} onChange={e=>setSearch(e.target.value)}/><div style={{maxHeight:300,overflow:'auto'}}>{visible.map(i=><Checkbox key={i.variantId} label={<span>{i.name} <span className="muted">{i.sku}</span></span>} checked={picked.has(i.variantId)} onChange={()=>setPicked(cur=>{const next=new Set(cur);if(next.has(i.variantId))next.delete(i.variantId);else next.add(i.variantId);return next;})}/>)}</div><span className="muted">{picked.size} item{picked.size===1?'':'s'} selected</span></>:<Banner tone="warn" title={`All ${items.length} active items will be included.`}>Use this only when the store can complete the full physical count.</Banner>}</div>
    </Dialog>
  </div>;
}

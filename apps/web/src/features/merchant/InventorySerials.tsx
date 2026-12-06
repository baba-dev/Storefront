import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, ShieldCheck, Smartphone } from 'lucide-react';
import { Banner, Button, Combobox, DataGrid, Dialog, Field, Input, Panel, SearchInput, Select, Stat, StatusBadge, Textarea, useToast } from '@storefront/ui';
import type { SerialItem } from '../../api';
import { useSession } from '../../state/session';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';

type Item={variantId:string;name:string;sku:string;onHand:number};
const statusTone=(s:SerialItem['status'])=>s==='in_stock'?'success':s==='sold'?'neutral':s==='repair'?'warn':s==='retired'?'danger':'info';
export function InventorySerials({storeId,items}:{storeId:string;items:Item[]}){
  const {api,can}=useSession(),qc=useQueryClient(),toast=useToast();
  const query=useQuery({queryKey:['serial-items',storeId],queryFn:()=>api.listSerialItems(storeId)});
  const [q,setQ]=useState(''),[status,setStatus]=useState(''),[open,setOpen]=useState(false),[variantId,setVariantId]=useState<string|null>(null);
  const [kind,setKind]=useState<'serial'|'imei'>('serial'),[raw,setRaw]=useState(''),[months,setMonths]=useState('12'),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
  const identifiers=useMemo(()=>raw.split(/\r?\n|,/).map(v=>v.trim()).filter(Boolean),[raw]);
  const rows=useMemo(()=>(query.data??[]).filter(s=>(!status||s.status===status)&&`${s.identifier} ${s.productName} ${s.sku}`.toLowerCase().includes(q.trim().toLowerCase())),[query.data,q,status]);
  const submit=async()=>{if(!variantId)return;setBusy(true);try{await api.registerSerialItems({storeId,variantId,kind,identifiers,warrantyMonths:Number(months),note:note.trim()||undefined});await Promise.all([qc.invalidateQueries({queryKey:['serial-items',storeId]}),qc.invalidateQueries({queryKey:['products']})]);setOpen(false);setRaw('');setNote('');toast.show(`${identifiers.length} ${kind==='imei'?'IMEI':'serial'} record${identifiers.length===1?'':'s'} registered.`);}catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(false);}};
  const setItemStatus=async(item:SerialItem,next:'in_stock'|'repair'|'retired')=>{try{await api.updateSerialItem(item.id,{status:next});await qc.invalidateQueries({queryKey:['serial-items',storeId]});toast.show(`${item.identifier} marked ${next.replace('_',' ')}.`);}catch(e){toast.show(describeError(e).message,'danger');}};
  const inStock=(query.data??[]).filter(s=>s.status==='in_stock').length,warranty=(query.data??[]).filter(s=>s.status==='sold'&&s.warrantyExpiresAt&&Date.parse(s.warrantyExpiresAt)>Date.now()).length;
  return <div className="stack">
    <div className="grid-stats"><Stat icon={Smartphone} label="Identified units in stock" value={query.data?String(inStock):'…'}/><Stat icon={ShieldCheck} label="Sold under warranty" value={query.data?String(warranty):'…'} note="Warranty is snapshotted at sale"/></div>
    <Banner tone="info" title="Exact-unit retail tracking">Scan a registered serial or IMEI at checkout. Storefront binds it to the sale line and warranty snapshot atomically; typed product selection cannot bypass the scan.</Banner>
    <Panel flush><div className="toolbar"><SearchInput className="grow" icon={<Search size={17}/>} aria-label="Search serials" placeholder="Search serial, IMEI, product or SKU" value={q} onChange={e=>setQ(e.target.value)}/><Select aria-label="Filter serial status" value={status} onChange={e=>setStatus(e.target.value)} style={{width:'auto'}}><option value="">All statuses</option><option value="in_stock">In stock</option><option value="sold">Sold</option><option value="repair">Repair</option><option value="retired">Retired</option></Select>{can('inventory:write')?<Button icon={<Plus size={17}/>} onClick={()=>setOpen(true)}>Register units</Button>:null}</div>
      <QueryBoundary query={query} rows={6}>{()=><DataGrid caption="Serial and IMEI register" rows={rows} rowKey={r=>r.id} emptyTitle="No serial-tracked units" emptyBody="Register identifiers against stock already on hand." columns={[
        {key:'id',header:'Identifier',render:r=><><span className="cell-strong mono">{r.identifier}</span><span className="cell-sub">{r.kind.toUpperCase()}</span></>},
        {key:'i',header:'Item',render:r=><>{r.productName}{r.variantName&&r.variantName!=='Default'?` — ${r.variantName}`:''}<span className="cell-sub">{r.sku??'—'}</span></>},
        {key:'s',header:'Status',render:r=><StatusBadge tone={statusTone(r.status)}>{r.status.replace('_',' ')}</StatusBadge>},
        {key:'w',header:'Warranty',render:r=>r.warrantyExpiresAt?`Until ${formatDateTime(r.warrantyExpiresAt)}`:r.warrantyMonths?`${r.warrantyMonths} months at sale`:'None'},
        {key:'a',header:'Actions',align:'right',render:r=>can('inventory:write')?<span className="row">{r.status==='in_stock'?<Button size="sm" variant="ghost" onClick={()=>void setItemStatus(r,'repair')}>Repair</Button>:r.status==='repair'?<Button size="sm" variant="ghost" onClick={()=>void setItemStatus(r,'in_stock')}>Return to stock</Button>:null}{!['sold','retired'].includes(r.status)?<Button size="sm" variant="ghost" onClick={()=>void setItemStatus(r,'retired')}>Retire</Button>:null}</span>:null},
      ]}/>}</QueryBoundary>
    </Panel>
    <Dialog open={open} onClose={()=>setOpen(false)} title="Register serial or IMEI units" description="Identifiers are attached to existing stock. Registration cannot exceed on-hand quantity." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!variantId||identifiers.length===0||!Number.isInteger(Number(months))||Number(months)<0||Number(months)>120} onClick={submit}>Register {identifiers.length||''}</Button></>}>
      <div className="stack"><Field label="Stock item"><Combobox label="Stock item" placeholder="Find product or SKU" value={variantId} onChange={setVariantId} options={items.map(i=>({value:i.variantId,label:i.name,hint:`${i.sku} · ${i.onHand} on hand`}))}/></Field><div className="sf-form-grid"><Field label="Identifier type"><Select value={kind} onChange={e=>setKind(e.target.value as 'serial'|'imei')}><option value="serial">Serial number</option><option value="imei">IMEI (validated)</option></Select></Field><Field label="Warranty months"><Input inputMode="numeric" value={months} onChange={e=>setMonths(e.target.value)}/></Field></div><Field label="Identifiers" hint="One per line or comma-separated"><Textarea rows={8} value={raw} onChange={e=>setRaw(e.target.value)} placeholder={kind==='imei'?'356938035643809':'SN-A1001\nSN-A1002'}/></Field><Field label="Note (optional)"><Input value={note} onChange={e=>setNote(e.target.value)}/></Field></div>
    </Dialog>
  </div>;
}

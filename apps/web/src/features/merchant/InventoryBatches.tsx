import {useMemo,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {CalendarClock,Plus,Search,TriangleAlert} from 'lucide-react';
import {Banner,Button,Combobox,DataGrid,Dialog,Field,Input,Panel,SearchInput,Select,Stat,StatusBadge,Textarea,useToast} from '@storefront/ui';
import type {InventoryBatch} from '../../api';
import {useSession} from '../../state/session';
import {QueryBoundary} from '../../components/QueryBoundary';
import {describeError} from '../../lib/errors';
import {formatDateTime} from '../../lib/format';

type Item={variantId:string;name:string;sku:string;onHand:number};
const tone=(batch:InventoryBatch)=>batch.status==='quarantined'?'warn':batch.status==='exhausted'?'neutral':batch.expiryAt&&Date.parse(batch.expiryAt)<Date.now()?'danger':'success';
export function InventoryBatches({storeId,items}:{storeId:string;items:Item[]}){
  const {api,can}=useSession(),qc=useQueryClient(),toast=useToast();
  const query=useQuery({queryKey:['inventory-batches',storeId],queryFn:()=>api.listInventoryBatches(storeId)});
  const [q,setQ]=useState(''),[status,setStatus]=useState(''),[open,setOpen]=useState(false),[variantId,setVariantId]=useState<string|null>(null);
  const [batchNumber,setBatchNumber]=useState(''),[quantity,setQuantity]=useState(''),[expiry,setExpiry]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
  const rows=useMemo(()=>(query.data??[]).filter(b=>(!status||b.status===status)&&`${b.batchNumber} ${b.productName} ${b.sku}`.toLowerCase().includes(q.toLowerCase())),[query.data,q,status]);
  const expiring=(query.data??[]).filter(b=>b.status==='active'&&b.expiryAt&&Date.parse(b.expiryAt)<Date.now()+30*86400000).length;
  const submit=async()=>{if(!variantId)return;setBusy(true);try{await api.registerInventoryBatch({storeId,variantId,batchNumber:batchNumber.trim(),quantity:Number(quantity),expiryAt:expiry?Math.floor(new Date(`${expiry}T23:59:59Z`).getTime()/1000):null,note:note.trim()||undefined});await qc.invalidateQueries({queryKey:['inventory-batches',storeId]});setOpen(false);setBatchNumber('');setQuantity('');setExpiry('');setNote('');toast.show('Batch assigned to current stock.');}catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(false);}};
  const changeStatus=async(batch:InventoryBatch,next:'active'|'quarantined')=>{try{await api.updateInventoryBatch(batch.id,{status:next});await qc.invalidateQueries({queryKey:['inventory-batches',storeId]});toast.show(`${batch.batchNumber} marked ${next}.`);}catch(e){toast.show(describeError(e).message,'danger');}};
  return <div className="stack">
    <div className="grid-stats"><Stat icon={CalendarClock} label="Open batches" value={query.data?String((query.data??[]).filter(b=>b.status==='active'&&b.quantity>0).length):'…'}/><Stat icon={TriangleAlert} label="Expired / next 30 days" value={query.data?String(expiring):'…'} note="Expired batches are never selected at checkout"/></div>
    <Banner tone="info" title="FEFO is enforced by the server">For batch-tracked items, checkout consumes the earliest non-expired stock first. A sale cannot fall through to an expired or quarantined batch.</Banner>
    <Panel flush><div className="toolbar"><SearchInput className="grow" icon={<Search size={17}/>} aria-label="Search batches" placeholder="Search batch, product or SKU" value={q} onChange={e=>setQ(e.target.value)}/><Select aria-label="Filter batch status" value={status} onChange={e=>setStatus(e.target.value)} style={{width:'auto'}}><option value="">All statuses</option><option value="active">Active</option><option value="quarantined">Quarantined</option><option value="exhausted">Exhausted</option></Select>{can('inventory:write')?<Button icon={<Plus size={17}/>} onClick={()=>setOpen(true)}>Register batch</Button>:null}</div>
      <QueryBoundary query={query} rows={6}>{()=><DataGrid caption="Batch and expiry register" rows={rows} rowKey={b=>b.id} emptyTitle="No batch-tracked stock" emptyBody="Assign a batch number and optional expiry to stock already on hand." columns={[
        {key:'b',header:'Batch',render:b=><><span className="cell-strong mono">{b.batchNumber}</span><span className="cell-sub">{b.productName}{b.sku?` · ${b.sku}`:''}</span></>},
        {key:'e',header:'Expiry',render:b=>b.expiryAt?formatDateTime(b.expiryAt):<span className="muted">No expiry</span>},
        {key:'q',header:'Available',align:'right',render:b=>b.quantity},
        {key:'s',header:'Status',render:b=><StatusBadge tone={tone(b)}>{b.status==='active'&&b.expiryAt&&Date.parse(b.expiryAt)<Date.now()?'expired':b.status}</StatusBadge>},
        {key:'a',header:'Actions',align:'right',render:b=>can('inventory:write')&&b.status!=='exhausted'?<Button size="sm" variant="ghost" onClick={()=>void changeStatus(b,b.status==='active'?'quarantined':'active')}>{b.status==='active'?'Quarantine':'Activate'}</Button>:null},
      ]}/>}</QueryBoundary>
    </Panel>
    <Dialog open={open} onClose={()=>setOpen(false)} title="Register inventory batch" description="This assigns identity to stock already on hand; it does not receive new stock." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!variantId||!batchNumber.trim()||!Number.isInteger(Number(quantity))||Number(quantity)<=0} onClick={submit}>Register batch</Button></>}>
      <div className="stack"><Field label="Stock item"><Combobox label="Stock item" value={variantId} onChange={setVariantId} placeholder="Find product or SKU" options={items.map(i=>({value:i.variantId,label:i.name,hint:`${i.sku} · ${i.onHand} on hand`}))}/></Field><div className="sf-form-grid"><Field label="Batch / lot number"><Input value={batchNumber} onChange={e=>setBatchNumber(e.target.value)}/></Field><Field label="Quantity"><Input inputMode="numeric" value={quantity} onChange={e=>setQuantity(e.target.value)}/></Field></div><Field label="Expiry date (optional)"><Input type="date" value={expiry} onChange={e=>setExpiry(e.target.value)}/></Field><Field label="Note (optional)"><Textarea rows={3} value={note} onChange={e=>setNote(e.target.value)}/></Field></div>
    </Dialog>
  </div>;
}

import {useMemo,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Boxes,PackagePlus,Plus,Trash2} from 'lucide-react';
import {Banner,Button,Combobox,DataGrid,Dialog,Field,IconButton,Input,Panel,Stat,useToast} from '@storefront/ui';
import type {BundleDefinition} from '../../api';
import {useSession} from '../../state/session';
import {QueryBoundary} from '../../components/QueryBoundary';
import {describeError} from '../../lib/errors';
import {useMoney} from '../../components/useMoney';

export function InventoryBundles({storeId}:{storeId:string}){
  const {api,can}=useSession(),qc=useQueryClient(),toast=useToast(),{fmt}=useMoney();
  const bundles=useQuery({queryKey:['bundles'],queryFn:()=>api.listBundles()});
  const products=useQuery({queryKey:['products','all'],queryFn:()=>api.listAllProducts()});
  const inventory=useQuery({queryKey:['inventory-full',storeId],queryFn:()=>api.listInventory(storeId)});
  const stock=new Map((inventory.data??[]).map(i=>[i.variantId,i.onHand]));
  const variants=useMemo(()=>(products.data??[]).flatMap(p=>p.variants.map(v=>({...v,productName:p.name,label:p.variants.length>1?`${p.name} — ${v.name}`:p.name}))),[products.data]);
  const eligibleComponents=variants.filter(v=>v.trackStock&&!v.isBundle&&v.trackingMode!=='serial'&&!v.batchTracking&&v.measurementMode!=='weighted');
  const [open,setOpen]=useState(false),[bundleId,setBundleId]=useState<string|null>(null),[parts,setParts]=useState<Array<{variantId:string|null;quantity:string}>>([{variantId:null,quantity:'1'}]),[busy,setBusy]=useState(false);
  const edit=(bundle?:BundleDefinition)=>{setBundleId(bundle?.variantId??null);setParts(bundle?.components.map(c=>({variantId:c.variantId,quantity:String(c.quantity)}))??[{variantId:null,quantity:'1'}]);setOpen(true);};
  const valid=!!bundleId&&parts.length>0&&parts.every(p=>p.variantId&&Number.isInteger(Number(p.quantity))&&Number(p.quantity)>0)&&new Set(parts.map(p=>p.variantId)).size===parts.length;
  const submit=async()=>{if(!bundleId||!valid)return;setBusy(true);try{await api.updateBundle(bundleId,parts.map(p=>({variantId:p.variantId!,quantity:Number(p.quantity)})));await Promise.all([qc.invalidateQueries({queryKey:['bundles']}),qc.invalidateQueries({queryKey:['products']})]);setOpen(false);toast.show('Bundle components saved.');}catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(false);}};
  const disable=async(id:string)=>{try{await api.disableBundle(id);await Promise.all([qc.invalidateQueries({queryKey:['bundles']}),qc.invalidateQueries({queryKey:['products']})]);toast.show('Bundle disabled; item restored to normal stock tracking.');}catch(e){toast.show(describeError(e).message,'danger');}};
  return <div className="stack"><div className="grid-stats"><Stat icon={Boxes} label="Bundles & multipacks" value={bundles.data?String(bundles.data.length):'…'}/><Stat icon={PackagePlus} label="Component links" value={bundles.data?String(bundles.data.reduce((n,b)=>n+b.components.length,0)):'…'}/></div>
    <Banner tone="info" title="One sale item, real component stock">The bundle keeps its retail price, tax and receipt line. Storefront never creates bundle stock: checkout atomically consumes each component and returns restore the same components.</Banner>
    <Panel flush><div className="toolbar"><span className="grow muted">Bundles stay deliberately single-level—no nested kits or warehouse assembly workflows.</span>{can('catalog:write')?<Button icon={<Plus size={17}/>} onClick={()=>edit()}>Configure bundle</Button>:null}</div>
      <QueryBoundary query={bundles} rows={5}>{rows=><DataGrid caption="Retail bundles" rows={rows} rowKey={r=>r.variantId} emptyTitle="No retail bundles" emptyBody="Create a gift set, meal deal, starter kit or multipack from existing stock items." columns={[
        {key:'b',header:'Bundle',render:r=><><span className="cell-strong">{r.productName}{r.variantName!=='Default'?` — ${r.variantName}`:''}</span><span className="cell-sub">{r.sku??'—'} · {fmt(r.priceMinor)}</span></>},
        {key:'c',header:'Components',render:r=><span>{r.components.map(c=>`${c.quantity}× ${c.productName}${c.variantName!=='Default'?` (${c.variantName})`:''}`).join(' · ')}</span>},
        {key:'a',header:'Actions',align:'right',render:r=>can('catalog:write')?<span className="row"><Button size="sm" variant="secondary" onClick={()=>edit(r)}>Edit</Button><Button size="sm" variant="ghost" onClick={()=>void disable(r.variantId)}>Disable</Button></span>:null},
      ]}/>}</QueryBoundary>
    </Panel>
    <Dialog wide open={open} onClose={()=>setOpen(false)} title="Configure retail bundle" description="Choose a zero-stock catalog item as the sellable bundle, then define whole-unit components." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={submit}>Save bundle</Button></>}>
      <div className="stack"><Field label="Bundle item"><Combobox label="Bundle item" value={bundleId} onChange={setBundleId} placeholder="Find zero-stock item" options={variants.filter(v=>(stock.get(v.id)??0)===0&&v.measurementMode!=='weighted'&&v.trackingMode!=='serial'&&!v.batchTracking).map(v=>({value:v.id,label:v.label,hint:`${v.sku} · ${fmt(v.priceMinor)}`}))}/></Field>
        <div className="stack">{parts.map((part,index)=><div className="row" key={index} style={{alignItems:'end'}}><div className="grow"><Field label={`Component ${index+1}`}><Combobox label={`Component ${index+1}`} value={part.variantId} onChange={value=>setParts(parts.map((p,i)=>i===index?{...p,variantId:value}:p))} placeholder="Find stock item" options={eligibleComponents.filter(v=>v.id!==bundleId).map(v=>({value:v.id,label:v.label,hint:`${v.sku} · ${stock.get(v.id)??0} on hand`}))}/></Field></div><Field label="Qty"><Input inputMode="numeric" style={{width:90}} value={part.quantity} onChange={e=>setParts(parts.map((p,i)=>i===index?{...p,quantity:e.target.value}:p))}/></Field><IconButton label="Remove component" disabled={parts.length===1} onClick={()=>setParts(parts.filter((_,i)=>i!==index))}><Trash2 size={17}/></IconButton></div>)}</div>
        <Button variant="secondary" icon={<Plus size={16}/>} disabled={parts.length>=50} onClick={()=>setParts([...parts,{variantId:null,quantity:'1'}])}>Add component</Button>
      </div>
    </Dialog>
  </div>;
}

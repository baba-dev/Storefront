import {useMemo,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Scale,ScanBarcode} from 'lucide-react';
import {Banner,Button,Combobox,DataGrid,Dialog,Field,Input,Panel,Select,Stat,StatusBadge,useToast} from '@storefront/ui';
import {useSession} from '../../state/session';
import {describeError} from '../../lib/errors';

type Item={variantId:string;name:string;sku:string;onHand:number;measurementMode?:'unit'|'weighted';unit?:string;quantityScale?:number;quantityStep?:number;scalePlu?:string|null};
export function InventoryWeighted({items}:{items:Item[]}){
  const {api,can}=useSession(),qc=useQueryClient(),toast=useToast();
  const products=useQuery({queryKey:['products','all'],queryFn:()=>api.listAllProducts()});
  const enriched=useMemo(()=>items.map(item=>{const variant=products.data?.flatMap(p=>p.variants).find(v=>v.id===item.variantId);return {...item,...variant,variantId:item.variantId,name:item.name,sku:item.sku,onHand:item.onHand};}),[items,products.data]);
  const rows=enriched.filter(item=>item.measurementMode==='weighted');
  const [open,setOpen]=useState(false),[variantId,setVariantId]=useState<string|null>(null),[unit,setUnit]=useState<'kg'|'l'>('kg'),[plu,setPlu]=useState(''),[step,setStep]=useState('5'),[busy,setBusy]=useState(false);
  const submit=async()=>{if(!variantId)return;setBusy(true);try{await api.updateVariantMeasurement(variantId,{mode:'weighted',unit,scalePlu:plu,quantityStep:Number(step)});await qc.invalidateQueries({queryKey:['products']});setOpen(false);toast.show('Weighted quantity and scale PLU enabled.');}catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(false);}};
  const disable=async(id:string)=>{try{await api.updateVariantMeasurement(id,{mode:'unit'});await qc.invalidateQueries({queryKey:['products']});toast.show('Item restored to whole-unit measurement.');}catch(e){toast.show(describeError(e).message,'danger');}};
  return <div className="stack"><div className="grid-stats"><Stat icon={Scale} label="Weighted products" value={String(rows.length)}/><Stat icon={ScanBarcode} label="Scale PLUs" value={String(rows.filter(r=>r.scalePlu).length)} note="EAN-13 prefixes 20–29"/></div>
    <Banner tone="info" title="Fixed-point quantities, exact money">Storefront stores grams or millilitres as integers and prices them against a 1000-unit kg/litre basis. No floating-point quantity reaches stock, tax or payment records.</Banner>
    <Panel flush><div className="toolbar"><span className="grow muted">Configure only at zero stock so existing quantities can never be reinterpreted.</span>{can('catalog:write')?<Button onClick={()=>setOpen(true)}>Configure weighted item</Button>:null}</div><DataGrid caption="Weighted products" rows={rows} rowKey={r=>r.variantId} emptyTitle="No weighted products" emptyBody="Configure produce, deli, bulk goods or liquids with a scale PLU." columns={[
      {key:'i',header:'Item',render:r=><><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></>},
      {key:'u',header:'Unit',render:r=><StatusBadge tone="info">per {r.unit}</StatusBadge>},
      {key:'p',header:'Scale PLU',render:r=><span className="mono">{r.scalePlu}</span>},
      {key:'s',header:'Increment',render:r=>`${r.quantityStep??1} ${r.unit==='kg'?'g':'ml'}`},
      {key:'a',header:'Actions',align:'right',render:r=>can('catalog:write')?<Button size="sm" variant="ghost" disabled={r.onHand!==0} onClick={()=>void disable(r.variantId)}>Use whole units</Button>:null},
    ]}/></Panel>
    <Dialog open={open} onClose={()=>setOpen(false)} title="Configure weighted product" description="The selected item must have zero stock and cannot also use serial or batch tracking." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel</Button><Button loading={busy} disabled={!variantId||!/^\d{5}$/.test(plu)||!Number.isInteger(Number(step))||Number(step)<1||Number(step)>1000} onClick={submit}>Enable weighted sales</Button></>}>
      <div className="stack"><Field label="Zero-stock item"><Combobox label="Zero-stock item" value={variantId} onChange={setVariantId} placeholder="Find product or SKU" options={enriched.filter(i=>i.onHand===0&&i.measurementMode!=='weighted').map(i=>({value:i.variantId,label:i.name,hint:i.sku}))}/></Field><div className="sf-form-grid"><Field label="Priced unit"><Select value={unit} onChange={e=>setUnit(e.target.value as 'kg'|'l')}><option value="kg">Kilogram (kg)</option><option value="l">Litre (l)</option></Select></Field><Field label="5-digit scale PLU"><Input inputMode="numeric" maxLength={5} value={plu} onChange={e=>setPlu(e.target.value.replace(/\D/g,'').slice(0,5))}/></Field></div><Field label={`Smallest increment (${unit==='kg'?'grams':'millilitres'})`} hint="Most produce scales use 5 g; liquids often use 1 ml."><Input inputMode="numeric" value={step} onChange={e=>setStep(e.target.value)}/></Field></div>
    </Dialog>
  </div>;
}

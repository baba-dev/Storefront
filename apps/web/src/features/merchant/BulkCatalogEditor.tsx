import { useState } from 'react';
import { Banner, Button, DataGrid, Dialog, Field, Input, Select, useToast } from '@storefront/ui';
import type { CatalogBulkEdit, CatalogBulkPreviewRow, Category, Product } from '../../api';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { describeError } from '../../lib/errors';
import { newId } from '../../lib/format';
import { isOutcomeUnknown } from '../../state/sales-queue';
import { parseMajor } from '../../lib/money';

type Mode='keep'|'set'|'percent';
export function BulkCatalogEditor({products,categories,onClose,onDone}:{products:Product[];categories:Category[];onClose:()=>void;onDone:()=>Promise<void>}){
  const {api}=useSession(),{fmt,currency,locale}=useMoney(),toast=useToast();
  const [priceMode,setPriceMode]=useState<Mode>('percent'),[priceValue,setPriceValue]=useState('0');
  const [costMode,setCostMode]=useState<Mode>('keep'),[costValue,setCostValue]=useState('0');
  const [categoryId,setCategoryId]=useState('keep'),[status,setStatus]=useState('keep');
  const [preview,setPreview]=useState<CatalogBulkPreviewRow[]|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[key,setKey]=useState(newId),[uncertain,setUncertain]=useState(false);
  const variantIds=products.flatMap(p=>p.variants.map(v=>v.id));
  const operation=(mode:Mode,value:string):CatalogBulkEdit['price']=>{
    if(mode==='keep')return {mode:'keep'};
    if(mode==='percent')return {mode:'percent',basisPoints:Math.round(Number(value)*100)};
    return {mode:'set',valueMinor:parseMajor(value,currency,locale)??-1};
  };
  const body=():CatalogBulkEdit=>({variantIds,price:operation(priceMode,priceValue),cost:operation(costMode,costValue),...(categoryId!=='keep'?{categoryId:categoryId==='none'?null:categoryId}:{}),...(status!=='keep'?{status:status as 'active'|'archived'}:{})});
  const validValue=(mode:Mode,value:string)=>mode==='keep'||(mode==='percent'?Number.isFinite(Number(value))&&Number(value)>=-100&&Number(value)<=1000:(parseMajor(value,currency,locale)??-1)>=0);
  const valid=validValue(priceMode,priceValue)&&validValue(costMode,costValue)&&variantIds.length>0&&!(priceMode==='keep'&&costMode==='keep'&&categoryId==='keep'&&status==='keep');
  const loadPreview=async()=>{setBusy(true);setError(null);try{const p=await api.previewCatalogBulkUpdate(body());setPreview(p.rows);}catch(e){setError(describeError(e).message);}finally{setBusy(false);}};
  const commit=async()=>{if(!preview)return;setBusy(true);setError(null);try{await api.commitCatalogBulkUpdate(body(),Object.fromEntries(preview.map(r=>[r.variantId,r.catalogVersion])),key);toast.show(`${preview.length} variant${preview.length===1?'':'s'} updated atomically.`);await onDone();onClose();}catch(e){setError(describeError(e).message);if(isOutcomeUnknown(e)){setUncertain(true);}else{setUncertain(false);setKey(newId());setPreview(null);}}finally{setBusy(false);}};
  return <Dialog open onClose={onClose} title={`Bulk catalog editor · ${products.length} product${products.length===1?'':'s'}`} description="Preview every price and cost change. Commit is all-or-nothing and refuses stale catalog rows." dismissible={!busy&&!uncertain} footer={<><Button variant="secondary" disabled={busy||uncertain} onClick={onClose}>Cancel</Button>{preview?<Button loading={busy} onClick={commit}>{uncertain?'Retry original reference':`Commit ${preview.length} variants`}</Button>:<Button loading={busy} disabled={!valid} onClick={loadPreview}>Preview changes</Button>}</>}>
    <div className="stack">{error?<Banner tone="danger" title="Bulk edit failed">{error}</Banner>:null}{uncertain?<Banner tone="warn" title="Commit outcome unknown">Retry the original operation. Do not apply another percentage change until the outcome is confirmed.</Banner>:null}{preview?<><Banner tone="warn" title="Review before committing">Another catalog edit will make this preview stale and the server will reject it without partial changes.</Banner><DataGrid caption="Bulk update preview" rows={preview} rowKey={r=>r.variantId} columns={[
      {key:'i',header:'Item',render:r=><>{r.productName}<span className="cell-sub">{r.variantName} · {r.sku??'—'}</span></>},
      {key:'p',header:'Price',align:'right',render:r=><span className="mono">{fmt(r.priceMinor)} → <strong>{fmt(r.newPriceMinor)}</strong></span>},
      {key:'c',header:'Cost',align:'right',render:r=><span className="mono">{fmt(r.costMinor)} → <strong>{fmt(r.newCostMinor)}</strong></span>},
    ]}/><Button variant="ghost" disabled={busy||uncertain} onClick={()=>setPreview(null)}>Change settings</Button></>:<><div className="sf-form-grid"><Field label="Price action"><Select value={priceMode} onChange={e=>setPriceMode(e.target.value as Mode)}><option value="percent">Adjust by percent</option><option value="set">Set exact price</option><option value="keep">Keep unchanged</option></Select></Field>{priceMode!=='keep'?<Field label={priceMode==='percent'?'Price change (%)':`New price (${currency})`}><Input inputMode="decimal" value={priceValue} onChange={e=>setPriceValue(e.target.value)}/></Field>:<span/>}<Field label="Cost action"><Select value={costMode} onChange={e=>setCostMode(e.target.value as Mode)}><option value="keep">Keep unchanged</option><option value="percent">Adjust by percent</option><option value="set">Set exact cost</option></Select></Field>{costMode!=='keep'?<Field label={costMode==='percent'?'Cost change (%)':`New cost (${currency})`}><Input inputMode="decimal" value={costValue} onChange={e=>setCostValue(e.target.value)}/></Field>:<span/>}</div><div className="sf-form-grid"><Field label="Category"><Select value={categoryId} onChange={e=>setCategoryId(e.target.value)}><option value="keep">Keep unchanged</option><option value="none">Uncategorised</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field><Field label="Product status"><Select value={status} onChange={e=>setStatus(e.target.value)}><option value="keep">Keep unchanged</option><option value="active">Active</option><option value="archived">Inactive / archived</option></Select></Field></div>{!valid?<Banner tone="info">Choose at least one change. Percentage range is −100% to +1000%; exact values cannot be negative.</Banner>:null}</>}</div>
  </Dialog>;
}

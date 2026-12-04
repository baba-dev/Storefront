import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { barcodeQuietZones, encodeBarcode, type BarcodeSymbology } from '@storefront/domain';
import { Banner, Button, Dialog, Field, Input, Select, Checkbox, useToast } from '@storefront/ui';
import type { Product, Variant } from '../../api';
import { BarcodeSvg, buildStandaloneBarcodeSvg } from '../../components/BarcodeSvg';
import { useMoney } from '../../components/useMoney';
import { useSession } from '../../state/session';
import { describeError } from '../../lib/errors';

const presets = {
  roll50: { name: 'Thermal 50 × 25 mm', width: 50, height: 25, cols: 1, rows: 1, page: '50mm 25mm', margin: 0 },
  roll38: { name: 'Thermal 38 × 25 mm', width: 38, height: 25, cols: 1, rows: 1, page: '38mm 25mm', margin: 0 },
  roll60: { name: 'Thermal 60 × 40 mm', width: 60, height: 40, cols: 1, rows: 1, page: '60mm 40mm', margin: 0 },
  shelf: { name: 'A4 shelf tags · 14 labels · 90 × 35 mm', width: 90, height: 35, cols: 2, rows: 7, page: 'A4 portrait', margin: 8 },
  a4: { name: 'A4 · 24 labels · 60 × 32 mm', width: 60, height: 32, cols: 3, rows: 8, page: 'A4 portrait', margin: 8 },
} as const;
type Item = { product: Product; variant: Variant };
type Preset = typeof presets[keyof typeof presets];
const LIMIT = 200;

function problem(item: Item, format: BarcodeSymbology, width: number): string | null {
  if (!item.variant.barcode) return 'Assign a barcode first.';
  try {
    const encoded = encodeBarcode(item.variant.barcode, format);
    const modules = encoded.modules.length + barcodeQuietZones(encoded.format).reduce((a,b)=>a+b,0);
    // Conservative minimum module size; actual printer/scanner calibration is still required.
    if ((width - 4) / modules < (encoded.format === 'code128' ? 0.25 : 0.33)) return 'Choose a wider label for this code.';
    return null;
  } catch (error) { return error instanceof Error ? error.message : 'Invalid barcode.'; }
}
function Label({item,preset,format,price,sku,fmt}:{item:Item;preset:Preset;format:BarcodeSymbology;price:boolean;sku:boolean;fmt:(n:number)=>string}) {
  const v=item.variant;
  return <div className="sf-l2-label" style={{width:preset.width+'mm',height:preset.height+'mm'}}>
    <strong>{item.product.name}{v.name!=='Default'?' — '+v.name:''}</strong>
    {price?<span>{fmt(v.priceMinor)}</span>:null}
    <BarcodeSvg value={v.barcode ?? ''} symbology={format} height={18}/>
    {sku?<small>SKU: {v.sku}</small>:null}
  </div>;
}
export function BarcodeLabelStudio({products,onClose}:{products:Product[];onClose:()=>void}) {
  const {api,can}=useSession();
  const {fmt}=useMoney();
  const qc=useQueryClient(),toast=useToast();
  const [selectedCodes,setSelectedCodes]=useState<Record<string,string>>({});
  const [aliasDraft,setAliasDraft]=useState<Record<string,string>>({});
  const items=products.filter(p=>p.active).flatMap(product=>product.variants.map(variant=>{
    const selected=selectedCodes[variant.id];
    const code=selected&&(selected===variant.barcode||(variant.barcodeAliases??[]).includes(selected))?selected:variant.barcode??variant.barcodeAliases?.[0];
    return {product,variant:{...variant,barcode:code??null}};
  }));
  const [copies,setCopies]=useState<Record<string,number>>({});
  const [presetId,setPresetId]=useState<keyof typeof presets>('roll50');
  const [format,setFormat]=useState<BarcodeSymbology>('auto');
  const [price,setPrice]=useState(true),[sku,setSku]=useState(false);
  const [busy,setBusy]=useState<string|null>(null);
  const [filter,setFilter]=useState('');
  const [page,setPage]=useState(0);
  const matching=items.filter(({product,variant})=>[product.name,variant.name,variant.sku,variant.barcode??'',...(variant.barcodeAliases??[])].some(v=>v.toLowerCase().includes(filter.toLowerCase())));
  const currentPage=Math.min(page,Math.max(0,Math.ceil(matching.length/50)-1));
  const visible=matching.slice(currentPage*50,(currentPage+1)*50);
  const preset=presets[presetId];
  const chosen=items.filter(({variant})=>(copies[variant.id]??0)>0);
  const total=chosen.reduce((sum,{variant})=>sum+(copies[variant.id]??0),0);
  const invalid=chosen.filter(item=>problem(item,format,preset.width));
  const printable=total>0&&total<=LIMIT&&invalid.length===0&&!busy;
  const queue=printable?chosen.flatMap(item=>Array.from({length:copies[item.variant.id]??0},()=>item)):[];
  const pages=Array.from({length:Math.ceil(queue.length/(preset.cols*preset.rows))},(_,i)=>queue.slice(i*preset.cols*preset.rows,(i+1)*preset.cols*preset.rows));
  const generate=async(item:Item)=>{
    setBusy(item.variant.id);
    try {
      await api.generateVariantBarcode(item.variant.id);
      await Promise.all([qc.invalidateQueries({queryKey:['products']}),qc.invalidateQueries({queryKey:['catalog']})]);
      toast.show('Barcode saved. Review it before printing.');
    } catch(e) {toast.show(describeError(e).message,'danger');}
    finally {setBusy(null);}
  };
  const changeAlias=async(item:Item,remove?:string)=>{
    const id=item.variant.id,code=remove??aliasDraft[id]??'';
    if(!code)return;
    setBusy(id);
    try{
      if(remove)await api.removeVariantBarcodeAlias(id,code);
      else await api.addVariantBarcodeAlias(id,code,format);
      await Promise.all([qc.invalidateQueries({queryKey:['products']}),qc.invalidateQueries({queryKey:['catalog']})]);
      setSelectedCodes(old=>({...old,[id]:remove?'':code}));
      setAliasDraft(old=>({...old,[id]:''}));
      toast.show(remove?'Alternate barcode removed. Refresh other registers before resuming sales.':'Alternate barcode saved.');
    }catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(null);}
  };
  const download=()=>{
    const item=queue[0];if(!item||!item.variant.barcode)return;
    try {
      const svg=buildStandaloneBarcodeSvg(item.variant.barcode,{symbology:format,title:item.product.name,priceLabel:price?fmt(item.variant.priceMinor):undefined,sku:sku?item.variant.sku:undefined});
      const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
      const a=document.createElement('a');a.href=url;a.download='storefront-barcode.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){toast.show(describeError(e).message,'danger');}
  };
  return <>
    <Dialog wide open onClose={onClose} title="Barcode & sticker label studio" dismissible={!busy}
      footer={<><Button variant="secondary" disabled={!!busy} onClick={onClose}>Close</Button><Button variant="secondary" icon={<Download size={16}/>} disabled={!printable} onClick={download}>Download first SVG</Button><Button icon={<Printer size={16}/>} disabled={!printable} onClick={()=>window.print()}>Print {total} labels</Button></>}>
      <div className="stack">
        <div className="sf-form-grid">
          <Field label="Label paper"><Select value={presetId} onChange={e=>setPresetId(e.target.value as keyof typeof presets)}>{Object.entries(presets).map(([id,p])=><option key={id} value={id}>{p.name}</option>)}</Select></Field>
          <Field label="Symbology"><Select value={format} onChange={e=>setFormat(e.target.value as BarcodeSymbology)}><option value="auto">Auto — preserve exact identifier</option><option value="ean13">EAN-13</option><option value="upca">UPC-A</option><option value="ean8">EAN-8</option><option value="code128">Code 128</option></Select></Field>
        </div>
        <div className="row"><Checkbox label="Show price" checked={price} onChange={e=>setPrice(e.target.checked)}/><Checkbox label="Show SKU" checked={sku} onChange={e=>setSku(e.target.checked)}/></div>
        <Banner tone="info" title="Print at actual size (100%)">Generated 20-prefix barcodes are merchant-local identifiers, not manufacturer GTINs. Verify a sample with your scanner before a batch. UPC-A and zero-prefixed EAN-13 scan to the same identifier. Refresh other registers after changing barcode associations.</Banner>
        {total>LIMIT||invalid.length>0?<Banner tone="warn" title="Print job needs review">{total>LIMIT?'Reduce the batch to '+LIMIT+' labels. ':''}{invalid.length?invalid.length+' selected variants have invalid or missing barcodes.':''}</Banner>:null}
        <div className="row"><Input aria-label="Filter label items" placeholder="Find item, SKU or barcode" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}/><Button variant="secondary" onClick={()=>setCopies(old=>({...old,...Object.fromEntries(visible.filter(it=>!problem(it,format,preset.width)).map(it=>[it.variant.id,1]))}))}>One each (page)</Button><Button variant="secondary" onClick={()=>setCopies({})}>Clear</Button></div>
        <div className="stack" style={{maxHeight:300,overflow:'auto'}}>
          {visible.map(item=>{
            const {variant:v,product:p}=item,issue=problem(item,format,preset.width);
            const stored=p.variants.find(x=>x.id===v.id)!;
            const codes=[...new Set([stored.barcode,...(stored.barcodeAliases??[])].filter((x):x is string=>!!x))];
            return <div key={v.id} className="row" style={{justifyContent:'space-between',padding:8,borderBottom:'1px solid var(--line)'}}>
              <div style={{minWidth:0,flex:1}}><strong>{p.name} — {v.name}</strong><div className="muted mono">{v.barcode||'No barcode'} · {v.sku}</div>{issue?<small>{issue}</small>:null}
              {codes.length>1?<Field label="Barcode to print"><Select value={v.barcode??''} onChange={e=>setSelectedCodes(old=>({...old,[v.id]:e.target.value}))}>{codes.map(code=><option key={code} value={code}>{code}</option>)}</Select></Field>:null}
              {can('catalog:write')?<div className="row" style={{flexWrap:'wrap'}}><Input aria-label={'Additional barcode for '+p.name+' '+v.name} placeholder="Additional barcode" value={aliasDraft[v.id]??''} onChange={e=>setAliasDraft(old=>({...old,[v.id]:e.target.value}))}/><Button size="sm" variant="secondary" disabled={!!busy||!aliasDraft[v.id]} onClick={()=>void changeAlias(item)}>Associate</Button>{(stored.barcodeAliases??[]).filter(code=>code===v.barcode&&code!==stored.barcode).map(code=><Button key={code} size="sm" variant="ghost" disabled={!!busy} onClick={()=>void changeAlias(item,code)}>Remove alternate</Button>)}</div>:null}</div>
              {!stored.barcode&&can('catalog:write')?<Button size="sm" variant="secondary" disabled={!!busy} loading={busy===v.id} onClick={()=>void generate(item)}>Generate internal code</Button>:null}
              <Field label="Copies"><Input aria-label={'Copies for '+p.name+' '+v.name} type="number" min={0} max={LIMIT} value={String(copies[v.id]??0)} onChange={e=>{const n=Number(e.target.value);setCopies(old=>({...old,[v.id]:Number.isFinite(n)?Math.min(LIMIT,Math.max(0,Math.trunc(n))):0}));}} style={{width:76}}/></Field>
            </div>;
          })}
        </div>
        <div className="row" style={{justifyContent:'space-between'}}><span className="muted">{matching.length} matching variants</span><div className="row"><Button size="sm" variant="secondary" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</Button><span>{currentPage+1} / {Math.max(1,Math.ceil(matching.length/50))}</span><Button size="sm" variant="secondary" disabled={(currentPage+1)*50>=matching.length} onClick={()=>setPage(currentPage+1)}>Next</Button></div></div>
        <div className="sf-l2-preview">{queue.slice(0,6).map((item,i)=><Label key={i} item={item} preset={preset} format={format} price={price} sku={sku} fmt={fmt}/>)}</div>
      </div>
    </Dialog>
    {printable?createPortal(<div className="sf-l2-print" aria-hidden="true"><style>{'@media print { @page { size: '+preset.page+'; margin: '+preset.margin+'mm; } }'}</style>{pages.map((page,i)=><div key={i} className="sf-l2-page" style={{gridTemplateColumns:'repeat('+preset.cols+', '+preset.width+'mm)',gap:preset.cols===1?0:'2mm'}}>{page.map((item,j)=><Label key={j} item={item} preset={preset} format={format} price={price} sku={sku} fmt={fmt}/>)}</div>)}</div>,document.body):null}
  </>;
}

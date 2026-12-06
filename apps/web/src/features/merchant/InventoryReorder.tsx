import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, Download, Settings2, ShoppingCart } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, Field, Input, Panel, Stat, StatusBadge, Switch, useToast } from '@storefront/ui';
import type { ReorderSuggestion } from '../../api';
import { useSession } from '../../state/session';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError } from '../../lib/errors';
import { downloadCsv, toCsv } from '../../lib/csv';

export function InventoryReorder({storeId}:{storeId:string}){
  const {api,can}=useSession(),qc=useQueryClient(),toast=useToast();
  const query=useQuery({queryKey:['reorder-suggestions',storeId],queryFn:()=>api.listReorderSuggestions(storeId)});
  const [alertsOnly,setAlertsOnly]=useState(false),[editing,setEditing]=useState<ReorderSuggestion|null>(null),[busy,setBusy]=useState(false);
  const [form,setForm]=useState({reorderPoint:'',targetStock:'',leadTimeDays:'',safetyStock:'',enabled:true});
  const rows=useMemo(()=>alertsOnly?(query.data??[]).filter(r=>r.alert):(query.data??[]),[query.data,alertsOnly]);
  const alerts=(query.data??[]).filter(r=>r.alert).length,suggested=(query.data??[]).reduce((n,r)=>n+r.suggestedQuantity,0);
  const open=(r:ReorderSuggestion)=>{setEditing(r);setForm({reorderPoint:String(r.reorderPoint),targetStock:String(r.targetStock),leadTimeDays:String(r.leadTimeDays),safetyStock:String(r.safetyStock),enabled:r.enabled});};
  const save=async()=>{
    if(!editing)return;setBusy(true);
    try{await api.updateReorderPolicy(editing.variantId,{storeId,reorderPoint:Number(form.reorderPoint),targetStock:Number(form.targetStock),leadTimeDays:Number(form.leadTimeDays),safetyStock:Number(form.safetyStock),enabled:form.enabled});setEditing(null);await Promise.all([qc.invalidateQueries({queryKey:['reorder-suggestions',storeId]}),qc.invalidateQueries({queryKey:['inventory-full',storeId]})]);toast.show('Reorder policy updated.');}
    catch(e){toast.show(describeError(e).message,'danger');}finally{setBusy(false);}
  };
  const snooze=async(r:ReorderSuggestion)=>{try{await api.snoozeLowStockAlert(r.variantId,storeId,24);await qc.invalidateQueries({queryKey:['reorder-suggestions',storeId]});toast.show(`${r.productName} alert snoozed for 24 hours.`);}catch(e){toast.show(describeError(e).message,'danger');}};
  const exportPlan=()=>{downloadCsv(`storefront-reorder-${storeId}.csv`,toCsv(['Product','Variant','SKU','On hand','On order','Reorder point','Target','Sold (30d)','Suggested purchase quantity'],(query.data??[]).filter(r=>r.suggestedQuantity>0).map(r=>[r.productName,r.variantName,r.sku??'',r.onHand,r.onOrder,r.reorderPoint,r.effectiveTarget,r.sold30,r.suggestedQuantity])));};
  const valid=[form.reorderPoint,form.targetStock,form.leadTimeDays,form.safetyStock].every(v=>Number.isInteger(Number(v))&&Number(v)>=0)&&Number(form.targetStock)>=Number(form.reorderPoint)&&Number(form.leadTimeDays)<=365;
  return <div className="stack">
    <div className="grid-stats"><Stat icon={Bell} label="Active low-stock alerts" value={query.data?String(alerts):'…'} note="Includes incoming purchase quantities"/><Stat icon={ShoppingCart} label="Suggested purchase units" value={query.data?String(suggested):'…'} note="Advisory only — no PO is created automatically"/></div>
    <Banner tone="info" title="Retail guidance, not automatic procurement">Suggestions combine on-hand, open purchase orders, 30-day sales velocity, lead time and safety stock. Review supplier pack sizes before ordering.</Banner>
    <Panel flush><div className="toolbar"><Button variant={alertsOnly?'primary':'secondary'} aria-pressed={alertsOnly} icon={alertsOnly?<Bell size={17}/>:<BellOff size={17}/>} onClick={()=>setAlertsOnly(!alertsOnly)}>Alerts only</Button><Button variant="secondary" icon={<Download size={17}/>} disabled={!query.data?.some(r=>r.suggestedQuantity>0)} onClick={exportPlan}>Export reorder plan</Button></div>
      <QueryBoundary query={query} rows={6}>{()=><DataGrid caption="Reorder recommendations" rows={rows} rowKey={r=>r.variantId} emptyTitle={alertsOnly?'No active low-stock alerts':'No stock-tracked products'} emptyBody={alertsOnly?'Snoozed and healthy products are hidden.':'Add stock-tracked products to see reorder guidance.'} columns={[
        {key:'i',header:'Item',render:r=><><span className="cell-strong">{r.productName}{r.variantName!=='Default'?` — ${r.variantName}`:''}</span><span className="cell-sub">{r.sku??'—'} · {r.sold30} sold / 30d</span></>},
        {key:'s',header:'Stock',align:'right',sortValue:r=>r.onHand,render:r=><>{r.onHand}<span className="cell-sub">{r.onOrder?`+${r.onOrder} incoming`:r.daysCover===null?'No recent sales':`${r.daysCover.toFixed(1)} days cover`}</span></>},
        {key:'sug',header:'Suggested',align:'right',sortValue:r=>r.suggestedQuantity,render:r=><strong>{r.suggestedQuantity}</strong>},
        {key:'a',header:'Alert',render:r=>r.alert?<StatusBadge tone="warn">Low stock</StatusBadge>:r.suggestedQuantity>0?<StatusBadge tone="neutral">Review</StatusBadge>:<StatusBadge tone="success">Healthy</StatusBadge>},
        {key:'x',header:'Actions',align:'right',render:r=><span className="row">{r.alert&&can('inventory:write')?<Button size="sm" variant="ghost" onClick={()=>void snooze(r)}>Snooze 24h</Button>:null}{can('inventory:write')?<Button size="sm" variant="secondary" icon={<Settings2 size={15}/>} onClick={()=>open(r)}>Policy</Button>:null}</span>},
      ]}/>}</QueryBoundary>
    </Panel>
    <Dialog open={!!editing} onClose={()=>setEditing(null)} title={`Reorder policy — ${editing?.productName??''}`} description="Targets are per store. Suggestions remain advisory and never create a purchase order by themselves." dismissible={!busy} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setEditing(null)}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={save}>Save policy</Button></>}>
      <div className="stack"><div className="sf-form-grid"><Field label="Reorder point"><Input inputMode="numeric" value={form.reorderPoint} onChange={e=>setForm({...form,reorderPoint:e.target.value})}/></Field><Field label="Target stock"><Input inputMode="numeric" value={form.targetStock} onChange={e=>setForm({...form,targetStock:e.target.value})}/></Field><Field label="Supplier lead time (days)"><Input inputMode="numeric" value={form.leadTimeDays} onChange={e=>setForm({...form,leadTimeDays:e.target.value})}/></Field><Field label="Safety stock"><Input inputMode="numeric" value={form.safetyStock} onChange={e=>setForm({...form,safetyStock:e.target.value})}/></Field></div><Switch label="Enable low-stock alerts and reorder suggestions" checked={form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>{!valid?<Banner tone="danger">Use whole non-negative values; target must be at least the reorder point and lead time at most 365 days.</Banner>:null}</div>
    </Dialog>
  </div>;
}

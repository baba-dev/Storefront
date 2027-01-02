import {useEffect,useState} from 'react';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {Link} from 'react-router';
import {Search} from 'lucide-react';
import {Banner,Button,Checkbox,Dialog,Field,Input,Panel,Select,SearchInput} from '@storefront/ui';
import {roundCashMinor} from '@storefront/domain';
import type {CheckoutQuote} from '@storefront/contracts';
import type {Order,ReturnQuote,TenderMethod} from '../../api';
import {exchangeApi,fetchCheckoutQuote,fetchReturnQuote,type ExchangeRequest,type ExchangeResult} from '../../api/live';
import {useSession} from '../../state/session';
import {useMoney} from '../../components/useMoney';
import {parseMajor} from '../../lib/money';
import {newId} from '../../lib/format';
import {describeError,type FriendlyError} from '../../lib/errors';
import {offlineDB,pendingReturnKey,putPendingReturn,finishPendingReturn,type PendingReturn} from '../../lib/offline-db';
import {tenderLabel} from '../../lib/receipt-text';
import {useRemoteCatalog,type Sellable} from '../register/catalog';
type SavedExchange={operation:'exchange';idempotencyKey:string;status:'prepared'|'confirmed';request:ExchangeRequest;labels:{name:string;quantity:number}[]};
export function isPendingExchange(row:PendingReturn|null):boolean{
 if(!row)return false;try{return JSON.parse(row.bodyJson)?.operation==='exchange';}catch{return false;}
}
function decode(row:PendingReturn):SavedExchange{
 const body=JSON.parse(row.bodyJson) as SavedExchange;
 if(body.operation!=='exchange'||body.idempotencyKey!==row.idempotencyKey||body.request?.idempotencyKey!==row.idempotencyKey||body.request.replacement?.idempotencyKey!==row.idempotencyKey||!['prepared','confirmed'].includes(body.status))throw Error('Saved exchange is inconsistent. Do not settle again.');
 return body;
}
type Verified={key:string;shift:string;refund:ReturnQuote;replacement:CheckoutQuote;items:ExchangeRequest['items'];lines:ExchangeRequest['replacement']['lines']};
const methods=['cash','external_card','manual_upi'] as const;
function paymentPlan(q:CheckoutQuote,mode:TenderMethod|'split',cardText:string,upiText:string,currency:string,locale:string){
 let card=0,upi=0,cash=0;
 if(mode==='split'){
  const a=cardText.trim()?parseMajor(cardText,currency,locale):0,b=upiText.trim()?parseMajor(upiText,currency,locale):0;
  if(a===null||b===null||!Number.isSafeInteger(a+b)||a+b>q.totalMinor)return null;
  card=a;upi=b;const raw=q.totalMinor-card-upi;cash=roundCashMinor(raw,q.cashRoundingMinor);
  if(raw>0&&cash===0&&card+upi>0)return null;
 }else if(mode==='cash')cash=roundCashMinor(q.totalMinor,q.cashRoundingMinor);
 else if(mode==='external_card')card=q.totalMinor;else upi=q.totalMinor;
 const amounts={cash,external_card:card,manual_upi:upi};
 const tenders=methods.filter(m=>amounts[m]>0).map(method=>({method,amountMinor:amounts[method],...(method==='cash'?{}:{attestedByCashier:true})}));
 if(!tenders.length)tenders.push({method:'cash',amountMinor:0});
 const total=cash+card+upi;return Number.isSafeInteger(total)?{tenders,total,cash}:null;
}
export function ExchangeDialog({order,open,onClose,pending}:{order:Order;open:boolean;onClose:()=>void;pending:PendingReturn|null}){
 const {api,accountId,organizationId,workspace,mode,offlineSession}=useSession(),{fmt,currency,locale}=useMoney(),qc=useQueryClient();
 const [returnSerials,setReturnSerials]=useState<Record<string,string[]>>({});
 const [batchQty,setBatchQty]=useState<Record<string,Record<string,number>>>({});
 const [serialCode,setSerialCode]=useState('');
 const [qty,setQty]=useState<Record<string,number>>({}),[restock,setRestock]=useState<Record<string,boolean>>({}),[reason,setReason]=useState('Size or product exchange');
 const [selected,setSelected]=useState<(Sellable&{quantity:number;serialItemIds?:string[];serialNumbers?:string[]})[]>([]),[search,setSearch]=useState('');
 const [refundToCredit,setRefundToCredit]=useState(false);
 const [verified,setVerified]=useState<Verified|null>(null),[method,setMethod]=useState<TenderMethod|'split'>('cash'),[card,setCard]=useState(''),[upi,setUpi]=useState('');
 const [local,setLocal]=useState<PendingReturn|null>(null),[confirmed,setConfirmed]=useState(false),[result,setResult]=useState<ExchangeResult|null>(null),[reviewed,setReviewed]=useState(false);
 const [error,setError]=useState<FriendlyError|null>(null),[reviewOpen,setReviewOpen]=useState(false),[reviewNote,setReviewNote]=useState(''),[resolution,setResolution]=useState<'settlement_not_made'|'settlement_reconciled_outside_storefront'>('settlement_not_made');
 const [clock,setClock]=useState(Date.now());
 useEffect(()=>{if(open){setRefundToCredit(false);setQty({});setReturnSerials({});setBatchQty({});setSerialCode('');setRestock({});setReason('Size or product exchange');setSelected([]);setSearch('');setVerified(null);setMethod('cash');setCard('');setUpi('');setLocal(null);setConfirmed(false);setResult(null);setReviewed(false);setError(null);setReviewOpen(false);setReviewNote('');setResolution('settlement_not_made');setClock(Date.now());}},[open,order.id]);
 useEffect(()=>{if(!open)return;const t=window.setInterval(()=>setClock(Date.now()),1000);return()=>window.clearInterval(t);},[open]);
 const row=local??pending;
 let saved:SavedExchange|null=null;let corrupt=false;
 if(row)try{saved=decode(row);}catch{corrupt=true;}
 const scope=workspace.storeId?{accountId,organizationId,storeId:workspace.storeId}:null;
 const products=useRemoteCatalog(scope,search,null,open&&mode==='live'&&!offlineSession&&!row&&!verified&&workspace.storeId===order.storeId);
 const items=order.lines.filter(l=>(qty[l.id]??0)>0).map(l=>({orderItemId:l.id,quantity:qty[l.id]!,restock:restock[l.id]??true,...(l.batches?.length?{batchReturns:Object.entries(batchQty[l.id]??{}).filter(([,quantity])=>quantity>0).map(([id,quantity])=>({id,quantity}))}:{}),...(returnSerials[l.id]?.length?{serialItemIds:returnSerials[l.id]}:{})}));
 const plan=verified?paymentPlan(verified.replacement,method,card,upi,currency,locale):null;
 const expired=!!verified&&verified.replacement.expiresAt*1000<=clock;
 const validateOperator=async()=>{if(mode!=='live'||offlineSession)throw Error('Reconnect and sign in before settling an exchange.');const me=await api.me();if(me.user.id!==accountId||me.organization?.id!==organizationId)throw Error('Sign in to the original business and operator.');};
 const invalidate=()=>{for(const key of [['order',order.id],['orders'],['wallet'],['inventory'],['report'],['exchanges',order.id]])void qc.invalidateQueries({queryKey:key});};
 const quoteMutation=useMutation({mutationFn:async()=>{
  await validateOperator();if(workspace.storeId!==order.storeId||!workspace.registerId)throw Error('Select a register in the original store.');
  const shift=await api.activeSession(workspace.registerId);if(!shift||shift.storeId!==order.storeId)throw Error('Open a shift at the original store.');
  const key=newId(),lines=selected.map(p=>({variantId:p.variantId,quantity:p.quantity,...(p.serialItemIds?.length?{serialItemIds:p.serialItemIds}:{})}));
  const [refund,replacement]=await Promise.all([fetchReturnQuote(order.id,items),fetchCheckoutQuote({registerSessionId:shift.id,idempotencyKey:key,lines,...(order.customerId?{customerId:order.customerId}:{})})]);
  if(replacement.currency!==order.currency)throw Error('Replacement currency must match the original sale.');
  return {key,shift:shift.id,refund:refundToCredit?{...refund,payouts:[{method:'store_credit',amountMinor:refund.amountMinor}]}:refund,replacement,items,lines} satisfies Verified;
 },onSuccess:q=>{setVerified(q);setError(null);setClock(Date.now());},onError:e=>setError(describeError(e))});
 const prepare=useMutation({mutationFn:async()=>{
  if(!verified||!plan||verified.replacement.expiresAt*1000<=Date.now())throw Error('Verify a fresh quote before preparing settlement.');
  await validateOperator();
  const request:ExchangeRequest={...(refundToCredit?{refundToCredit:true}:{}),idempotencyKey:verified.key,items:verified.items,reason:reason.trim(),expectedRefundMinor:verified.refund.amountMinor,expectedPayouts:verified.refund.payouts,settlementConfirmed:true,externalSettlementAttested:true,
   replacement:{idempotencyKey:verified.key,registerSessionId:verified.shift,lines:verified.lines,quoteToken:verified.replacement.quoteToken,expectedPayableMinor:plan.total,tenders:plan.tenders,...(order.customerId?{customerId:order.customerId}:{})}};
  const body:SavedExchange={operation:'exchange',idempotencyKey:verified.key,status:'prepared',request,labels:selected.map(p=>({name:p.name,quantity:p.quantity}))};
  const stored=await putPendingReturn({accountId,organizationId},order,body);setLocal(stored);return stored;
 },onSuccess:()=>{setConfirmed(false);setError(null);},onError:e=>setError(describeError(e))});
 const commit=useMutation({mutationFn:async()=>{
  await validateOperator();const key=pendingReturnKey(accountId,organizationId,order.id);
  const exact=await offlineDB.transaction('rw',offlineDB.pendingReturns,async()=>{
   const current=await offlineDB.pendingReturns.get(key);if(!current)throw Error('Saved exchange is no longer pending. Reload the order.');
   const body=decode(current);
   if(body.status==='confirmed')return current;
   if(!confirmed)throw Error('Confirm the actual settlement first.');
   const updated={...current,bodyJson:JSON.stringify({...body,status:'confirmed'})};
   await offlineDB.pendingReturns.put(updated);return updated;
  });
  setLocal(exact);const posted=await exchangeApi.commit(order.id,decode(exact).request);
  await finishPendingReturn(exact).catch(()=>undefined);return posted;
 },onSuccess:r=>{setResult(r);setError(null);invalidate();},onError:e=>setError(describeError(e))});
 const review=useMutation({mutationFn:async()=>{
  await validateOperator();const current=await offlineDB.pendingReturns.get(pendingReturnKey(accountId,organizationId,order.id));if(!current)throw Error('Saved exchange not found.');
  const body=decode(current);await exchangeApi.review(order.id,{idempotencyKey:body.idempotencyKey,resolution,note:reviewNote.trim()});await finishPendingReturn(current);
 },onSuccess:()=>{setReviewed(true);setError(null);invalidate();},onError:e=>setError(describeError(e))});
 function add(p:Sellable){
  if(p.measurementMode==='weighted'&&!p.selectedQuantity){setError(describeError(Error('Scan the replacement scale barcode.')));return;}
  if(p.trackingMode==='serial'&&!p.serialItemId){setError(describeError(Error('Scan the replacement serial or IMEI.')));return;}
  setSelected(prev=>{
   if(p.serialItemId&&prev.some(x=>x.serialItemIds?.includes(p.serialItemId!)))return prev;
   return prev.some(x=>x.variantId===p.variantId)?prev.map(x=>x.variantId===p.variantId?{...x,quantity:Math.min(100000,x.quantity+(p.selectedQuantity??1)),...(p.serialItemId?{serialItemIds:[...(x.serialItemIds??[]),p.serialItemId],serialNumbers:[...(x.serialNumbers??[]),p.serialNumber??p.serialItemId]}:{})}:x):[...prev,{...p,quantity:p.selectedQuantity??1,...(p.serialItemId?{serialItemIds:[p.serialItemId],serialNumbers:[p.serialNumber??p.serialItemId]}:{})}];
  });
 }
 const scanSerial=useMutation({mutationFn:async()=>{
  const v=await api.findVariantByCode(serialCode.trim(),order.storeId);
  if(!v||(!v.selectedSerialItem&&!v.selectedQuantity))throw Error('No exact unit or scale barcode matched at this store.');
  return {variantId:v.id,productId:v.productId,productName:v.name,variantName:v.name,name:v.name,sku:v.sku,barcode:v.barcode??null,priceMinor:v.priceMinor,taxRateBps:v.taxRateBps??0,taxMode:v.taxMode,categoryId:null,trackStock:v.trackStock,allowBackorder:!!v.allowBackorder,trackingMode:v.trackingMode,measurementMode:v.measurementMode,quantityScale:v.quantityScale,priceBasisQuantity:v.priceBasisQuantity,quantityStep:v.quantityStep,unit:v.unit,selectedQuantity:v.selectedQuantity,serialItemId:v.selectedSerialItem?.id,serialNumber:v.selectedSerialItem?.identifier} satisfies Sellable;
 },onSuccess:p=>{add(p);setSerialCode('');setError(null);},onError:e=>setError(describeError(e))});
 const busy=quoteMutation.isPending||prepare.isPending||commit.isPending||review.isPending||scanSerial.isPending,done=!!result||reviewed;
 const locked=!!row||!!verified||busy;
 const savedTenders=saved?.request.replacement.tenders??(saved?.request.replacement.tender?[saved.request.replacement.tender]:[]);
 const payouts=saved?.request.expectedPayouts??verified?.refund.payouts??[];
 const replacementTenders=saved?savedTenders:plan?.tenders??[];
 const netCash=replacementTenders.filter(t=>t.method==='cash').reduce((a,t)=>a+t.amountMinor,0)-payouts.filter(t=>t.method==='cash').reduce((a,t)=>a+t.amountMinor,0);
 const external=payouts.some(t=>t.method!=='cash'&&t.method!=='store_credit'&&t.amountMinor>0)||replacementTenders.some(t=>t.method!=='cash'&&t.amountMinor>0);
 return <Dialog wide open={open} onClose={onClose} dismissible={!busy} title={'Exchange items — '+order.number}
 footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>{done?'Done':row?'Close (keep saved exchange)':'Cancel'}</Button>{!done&&!row&&!verified?<Button loading={quoteMutation.isPending} disabled={busy||items.length===0||selected.length===0||items.length+selected.length>50||reason.trim().length<3||offlineSession} onClick={()=>quoteMutation.mutate()}>Verify exchange amounts</Button>:null}{!done&&!row&&verified?<Button loading={prepare.isPending} disabled={busy||expired||!plan} onClick={()=>prepare.mutate()}>Save settlement intent</Button>:null}{!done&&saved&&!reviewOpen?<Button loading={commit.isPending} disabled={busy||(saved.status==='prepared'&&!confirmed)} onClick={()=>commit.mutate()}>{saved.status==='confirmed'?'Retry exact exchange':'Confirm settlement and record exchange'}</Button>:null}</>}>
 {done?<Banner tone="success" title={reviewed?'Exchange recovery reviewed':'Exchange recorded atomically'}>{result?<><p>Both the original return and replacement sale are recorded.</p><Link to={'/orders/'+result.replacement.id}>Open replacement {result.replacement.orderNumber}</Link></>:'Both transaction references are permanently fenced. No sale or refund was recorded by this review.'}</Banner>:<div className="stack">
 {error?<Banner tone="danger" title={error.title}>{error.message}</Banner>:null}
 {corrupt?<Banner tone="danger" title="Saved exchange cannot be read">Do not settle again. Contact an authorized manager with the original reference.</Banner>:null}
 {!row?<><Banner tone="info" title="Verify before settlement">Replacement items must already be in stock. The system records the return and replacement together; it does not initiate card or UPI transfers.</Banner>
 <Panel title="Return items"><ul className="list">{order.lines.map(l=>{const remaining=l.quantity-(l.returnedQuantity??0);return <li key={l.id}><div><strong>{l.name}</strong><small style={{display:'block'}}>{remaining} returnable</small>{l.serials?.filter(s=>s.status==='sold').map(s=><Checkbox key={s.id} label={s.kind.toUpperCase()+' '+s.identifier} checked={(returnSerials[l.id]??[]).includes(s.id)} disabled={locked} onChange={e=>{const next=e.target.checked?[...(returnSerials[l.id]??[]),s.id]:(returnSerials[l.id]??[]).filter(id=>id!==s.id);setReturnSerials(prev=>({...prev,[l.id]:next}));setQty(prev=>({...prev,[l.id]:next.length}));}}/>)}</div>{l.batches?.map(b=><Field key={b.id} label={'Batch '+b.batchNumber+' · '+(b.quantity-b.returnedQuantity)+' returnable'}><Input type="number" min={0} max={b.quantity-b.returnedQuantity} step={1} disabled={locked} value={batchQty[l.id]?.[b.id]??0} onChange={ev=>{const next={...batchQty[l.id],[b.id]:Math.max(0,Math.min(b.quantity-b.returnedQuantity,Math.floor(Number(ev.target.value)||0)))};setBatchQty({...batchQty,[l.id]:next});setQty({...qty,[l.id]:Object.values(next).reduce((sum,n)=>sum+n,0)});}}/></Field>)}<Field label={'Return quantity — '+l.name}><Input type="number" min={0} max={remaining} step={1} value={qty[l.id]??0} disabled={locked||remaining===0||!!l.serials?.length||!!l.batches?.length} onChange={e=>setQty(prev=>({...prev,[l.id]:Math.max(0,Math.min(remaining,Math.floor(Number(e.target.value)||0)))}))}/></Field>{(qty[l.id]??0)>0?<Checkbox label={'Restock '+l.name} checked={restock[l.id]??true} disabled={locked} onChange={e=>setRestock(prev=>({...prev,[l.id]:e.target.checked}))}/>:null}</li>;})}</ul></Panel>
 <Panel title="Replacement products"><div className="row"><Field label="Replacement serial / IMEI"><Input value={serialCode} disabled={locked} onChange={e=>setSerialCode(e.target.value)}/></Field><Button disabled={locked||!serialCode.trim()} loading={scanSerial.isPending} onClick={()=>scanSerial.mutate()}>Add exact unit</Button></div><SearchInput icon={<Search size={16} aria-hidden />} aria-label="Search replacement products" placeholder="Search name, SKU or barcode" value={search} onChange={e=>setSearch(e.target.value)} disabled={locked}/>{!locked&&search.trim().length>=2?<ul className="list">{(products.data??[]).slice(0,20).map(p=><li key={p.variantId}><span>{p.name} · {p.sku}</span><Button size="sm" variant="secondary" onClick={()=>add(p)} disabled={selected.length+items.length>=50&&!selected.some(x=>x.variantId===p.variantId)}>Add</Button></li>)}</ul>:null}
 <ul className="list">{selected.map(p=><li key={p.variantId}><strong>{p.name}{p.serialNumbers?.length?<small className="cell-sub">{p.serialNumbers.join(' · ')}</small>:null}</strong><Field label={'Replacement quantity — '+p.name}><Input type="number" min={1} max={100000} step={1} value={p.quantity} disabled={locked||p.trackingMode==='serial'} onChange={e=>setSelected(prev=>prev.map(x=>x.variantId===p.variantId?{...x,quantity:Math.max(1,Math.min(100000,Math.floor(Number(e.target.value)||1)))}:x))}/></Field><Button size="sm" variant="secondary" disabled={locked} onClick={()=>setSelected(prev=>prev.filter(x=>x.variantId!==p.variantId))}>Remove</Button></li>)}</ul>
 {products.isError?<small>Product search unavailable. Reconnect and try again.</small>:null}</Panel>
 {order.customerId&&<Field label="Refund method">
  <Select value={refundToCredit?'credit':'original'} disabled={locked} onChange={e=>setRefundToCredit(e.target.value==='credit')}>
   <option value="original">Original payment methods</option>
   <option value="credit">Store credit · {order.customerName||'Original customer'}</option>
  </Select>
 </Field>}
 <Field label="Exchange reason"><Input value={reason} maxLength={250} disabled={locked} onChange={e=>setReason(e.target.value)}/></Field>
 {verified?<><Button variant="secondary" disabled={busy} onClick={()=>{setVerified(null);setError(null);}}>Edit before settlement / refresh quote</Button>{expired?<Banner tone="warn" title="Quote expired">Do not settle. Refresh the quote first.</Banner>:null}<Field label="Replacement payment method"><Select value={method} disabled={busy} onChange={e=>setMethod(e.target.value as typeof method)}>{methods.map(m=><option key={m} value={m}>{tenderLabel[m]}</option>)}<option value="split">Split tender</option></Select></Field>{method==='split'?<><Field label="Replacement card amount"><Input value={card} disabled={busy} onChange={e=>setCard(e.target.value)}/></Field><Field label="Replacement UPI amount"><Input value={upi} disabled={busy} onChange={e=>setUpi(e.target.value)}/></Field><small>Cash is the rounded remainder.</small></>:null}{!plan?<Banner tone="warn" title="Check replacement payment amounts">The payment allocation must cover the exact quote.</Banner>:null}</>:null}</>:null}
 {(saved||verified&&plan)?<Panel title="Settlement amounts"><ul className="list">{payouts.map(p=><li key={'r'+p.method}><span>Refund · {tenderLabel[p.method]}</span><strong>{fmt(p.amountMinor)}</strong></li>)}{replacementTenders.map(t=><li key={'s'+t.method}><span>Replacement payment · {tenderLabel[t.method]}</span><strong>{fmt(t.amountMinor)}</strong></li>)}<li><strong>{netCash>0?'Collect net cash':netCash<0?'Pay out net cash':'No cash movement'}</strong><strong>{fmt(Math.abs(netCash))}</strong></li></ul>{external?<small>Complete each external refund and replacement charge separately on the terminal or UPI app; never treat them as verified by Storefront.</small>:null}</Panel>:null}
 {saved?<><Banner tone="warn" title={saved.status==='confirmed'?'Saved confirmation — do not settle again':'Settlement intent saved'}>Reference {saved.idempotencyKey}. {saved.status==='confirmed'?'Retry posts only this exact exchange. Do not repeat any money movement.':'Before confirming, verify the actual settlement against the amounts above. If uncertain, use manager reconciliation. Do not repeat payment or payout.'}</Banner>
 {saved.status==='prepared'?<>{Number(saved.request.replacement.quoteToken?.split('.')[0]??0)*1000<=clock?<Banner tone="warn" title="Original quote expired">Do not initiate settlement now. If money moved, reconcile the original reference; do not create another exchange.</Banner>:null}<Checkbox checked={confirmed} disabled={busy||reviewOpen} onChange={e=>setConfirmed(e.target.checked)} label="I verified the exact net cash and any separate external refund/charge shown above were settled (or no money was due)."/></>:null}
 <Button variant="secondary" disabled={busy} onClick={()=>setReviewOpen(!reviewOpen)}>{reviewOpen?'Cancel reconciliation':'Manager reconciliation'}</Button>
 {reviewOpen?<><Banner tone="warn" title="Fence both legs">Use only after verifying neither leg is committed and both external/cash settlement effects have been reconciled. This review does not move money.</Banner><Field label="Verified outcome"><Select value={resolution} onChange={e=>setResolution(e.target.value as typeof resolution)}><option value="settlement_not_made">No settlement was made</option><option value="settlement_reconciled_outside_storefront">Both settlement legs reconciled outside Storefront</option></Select></Field><Field label="Reconciliation evidence"><Input value={reviewNote} maxLength={600} onChange={e=>setReviewNote(e.target.value)}/></Field><Button variant="danger" loading={review.isPending} disabled={busy||reviewNote.trim().length<12} onClick={()=>review.mutate()}>Record manager review</Button></>:null}</>:null}
 </div>}
 </Dialog>;
}

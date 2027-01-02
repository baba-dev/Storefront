import "./wallet.css";
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, Printer, RotateCcw } from 'lucide-react';
import { Banner, Button, Checkbox, DataGrid, Dialog, Field, Input, Panel, Select, StatusBadge, type Chip, type Tone } from '@storefront/ui';
import type { Order, OrderLine, TenderMethod, ReturnBody, ViewFilters } from '../../api';
import { FilterBar } from '../../components/FilterBar';
import { SavedViews } from '../../components/SavedViews';
import { exportTable, majorAmount } from '../../lib/report-csv';
import { parseMajor } from '../../lib/money';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { addDays, formatDateTime, isoDay, newId } from '../../lib/format';
import { describeError, type FriendlyError } from '../../lib/errors';
import { isOutcomeUnknown } from '../../state/sales-queue';
import { tenderLabel } from '../../lib/receipt-text';
import { ReceiptActions } from '../register/Receipt';
import { useLineLabels } from '../../lib/useLineLabels';
import { offlineDB, pendingReturnKey, listPendingReturns, putPendingReturn, finishPendingReturn, useLiveQuery, type PendingReturn } from '../../lib/offline-db';
import { StorefrontApiError } from '../../lib/api';
import { fetchReturnQuote,reviewReturn,exchangeApi } from '../../api/live';
import { ExchangeDialog,isPendingExchange } from './ExchangeDialog';

export const statusTone = (s: Order['status']): Tone => s === 'completed' ? 'success' : s === 'partially_returned' ? 'warn' : s === 'returned' || s === 'voided' ? 'danger' : 'info';
const statusLabel = (s: Order['status']) => s.replace('_', ' ');

export function Orders() {
  const { api, workspace, accountId, organizationId, mode, can } = useSession();
  const pending=useLiveQuery(()=>mode==='live'?listPendingReturns(accountId,organizationId):Promise.resolve([]),[accountId,organizationId,mode],[] as PendingReturn[]).filter(row=>row.accountId===accountId&&row.organizationId===organizationId&&mode==='live');
  const { fmt, currency, locale } = useMoney();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const lookup = params.get('lookup') === '1';
  const storeId = workspace.storeId;
  const DEFAULTS = { from: isoDay(addDays(new Date(), -29)), to: isoDay(new Date()), q: '', status: 'all', method: 'all', cashierId: '', min: '', max: '' };
  const [f, setF] = useState(DEFAULTS);
  const [viewName, setViewName] = useState<string | null>(null);
  const set = (patch: Partial<typeof DEFAULTS>) => { setViewName(null); setF((cur) => ({ ...cur, ...patch })); };
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (lookup) searchRef.current?.focus(); }, [lookup]);

  const min = f.min.trim() ? parseMajor(f.min, currency, locale) : undefined;
  const max = f.max.trim() ? parseMajor(f.max, currency, locale) : undefined;
  const amountError = f.min.trim() && min === null ? 'Enter an amount like 250 or 250.50.' : f.max.trim() && max === null ? 'Enter an amount like 250 or 250.50.'
    : min != null && max != null && min > max ? 'The smallest amount is more than the largest.' : null;
  const query = {
    storeId: storeId!, from: f.from, to: f.to, search: f.q.trim() || undefined, status: f.status, method: f.method === 'all' ? undefined : f.method,
    cashierId: f.cashierId || undefined, minMinor: min ?? undefined, maxMinor: max ?? undefined,
  };
  const cashiers = useQuery({ queryKey: ['report', 'cashiers', storeId, f.from, f.to], enabled: !!storeId && can('reports:read'), staleTime: 60_000, queryFn: () => api.reportCashiers({ storeId: storeId!, from: f.from, to: f.to }) });
  const orders = useInfiniteQuery({
    queryKey: ['orders', storeId, query], enabled: !!storeId && !amountError && f.from <= f.to, initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => api.listOrdersPage({ ...query, cursor: pageParam, limit: 50 }),
    getNextPageParam: (last) => last.cursor ?? undefined,
  });
  const rows = useMemo(() => (orders.data?.pages ?? []).flatMap((p) => p.rows), [orders.data]);
  const total = rows.reduce((a, o) => a + o.totalMinor, 0);

  const cashierName = cashiers.data?.find((c) => c.cashierId === f.cashierId)?.cashierEmail ?? 'Staff member';
  const chips: Chip[] = [
    ...(f.q.trim() ? [{ id: 'q', label: `Search: ${f.q.trim()}`, onRemove: () => set({ q: '' }) }] : []),
    ...(f.status !== 'all' ? [{ id: 'status', label: `Status: ${statusLabel(f.status as Order['status'])}`, onRemove: () => set({ status: 'all' }) }] : []),
    ...(f.method !== 'all' ? [{ id: 'method', label: `Paid by: ${tenderLabel[f.method as TenderMethod]}`, onRemove: () => set({ method: 'all' }) }] : []),
    ...(f.cashierId ? [{ id: 'cashier', label: `Staff: ${cashierName}`, onRemove: () => set({ cashierId: '' }) }] : []),
    ...(f.min.trim() ? [{ id: 'min', label: `At least ${f.min}`, onRemove: () => set({ min: '' }) }] : []),
    ...(f.max.trim() ? [{ id: 'max', label: `At most ${f.max}`, onRemove: () => set({ max: '' }) }] : []),
  ];
  const dateChanged = f.from !== DEFAULTS.from || f.to !== DEFAULTS.to;
  const exportCsv = () => exportTable({
    filename: `orders-${f.from}-to-${f.to}.csv`, title: 'Orders', period: `${f.from} to ${f.to}${chips.length ? ` · ${chips.map((c) => String(c.label)).join(' · ')}` : ''}`,
    header: ['Order', 'Date', 'Customer', 'Staff', 'Payment', 'Status', `Discount (${currency})`, `Tax (${currency})`, `Total (${currency})`],
    rows: rows.map((o) => [o.number, o.createdAt, o.customerName ?? 'Walk-in', o.cashier ?? '', (o.paymentMethods?.length ? o.paymentMethods : [...new Set(o.payments.filter((p) => p.amountMinor > 0).map((x) => x.method))]).map((m) => tenderLabel[m]).join(' + '), statusLabel(o.status), majorAmount(o.discountMinor, currency, locale), majorAmount(o.taxMinor, currency, locale), majorAmount(o.totalMinor, currency, locale)]),
    footer: ['Total', '', '', '', '', '', '', '', majorAmount(total, currency, locale)],
  });
  const apply = (name: string, v: ViewFilters) => { setViewName(name); setF({ ...DEFAULTS, ...(Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Partial<typeof DEFAULTS>) }); };

  return (
    <div className="page">
      <PageHead art="printer" title="Sales & orders" subtitle={lookup ? 'Find the original sale, then choose Return items.' : 'Every sale recorded by the server for this store.'} />
      {can('sales:refund')&&pending.length>0?<Banner tone="warn" title="Refund or exchange recovery required"><ul className="list">{pending.map(row=><li key={row.key}><Link to={'/orders/'+row.orderId}>Recover {row.orderNumber}</Link></li>)}</ul>Do not pay out again. Recover the original request.</Banner>:null}
      {lookup ? <Banner tone="info" title="Returns.">Search by receipt number or customer, open the sale and choose “Return items”.</Banner> : null}
      <Panel flush>
        <FilterBar searchLabel="Search" searchRef={searchRef} placeholder="Receipt number or customer" search={f.q} onSearch={(q) => set({ q })} chips={chips}
          onClear={() => set({ q: '', status: 'all', method: 'all', cashierId: '', min: '', max: '' })}
          actions={<>
            <SavedViews scope="orders" current={f} active={viewName} hasFilters={chips.length > 0 || dateChanged} onApply={apply} />
            <Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>
          </>}
          filters={<>
            <Field label="From"><Input type="date" value={f.from} max={f.to} onChange={(e) => set({ from: e.target.value })} /></Field>
            <Field label="To"><Input type="date" value={f.to} min={f.from} onChange={(e) => set({ to: e.target.value })} /></Field>
            <Field label="Status"><Select value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="all">All</option><option value="completed">Completed</option><option value="partially_returned">Partially returned</option><option value="returned">Returned</option><option value="voided">Voided</option></Select></Field>
            <Field label="Paid by" hint="Orders with at least one payment of this kind."><Select value={f.method} onChange={(e) => set({ method: e.target.value })}><option value="all">Any method</option>{(Object.keys(tenderLabel) as TenderMethod[]).map((m) => <option key={m} value={m}>{tenderLabel[m]}</option>)}</Select></Field>
            {can('reports:read') ? <Field label="Staff"><Select value={f.cashierId} onChange={(e) => set({ cashierId: e.target.value })}><option value="">Everyone</option>{(cashiers.data ?? []).map((c) => <option key={c.cashierId} value={c.cashierId}>{c.cashierEmail}</option>)}</Select></Field> : null}
            <Field label="Amount from" error={amountError && f.min.trim() ? amountError : null}><Input inputMode="decimal" placeholder="0" value={f.min} onChange={(e) => set({ min: e.target.value })} /></Field>
            <Field label="Amount to" error={null}><Input inputMode="decimal" placeholder="Any" value={f.max} onChange={(e) => set({ max: e.target.value })} /></Field>
          </>} />
        <QueryBoundary query={orders} rows={6} label="Loading orders">{() => (
          <>
            <DataGrid<Order> caption="Orders" rows={rows} rowKey={(o) => o.id} initialSort={{ key: 'w', dir: 'desc' }} onRowActivate={(o) => navigate(`/orders/${o.id}`)}
              emptyTitle={chips.length ? 'No orders match these filters' : 'No orders in this range'} emptyBody={chips.length ? 'Remove a filter above or widen the dates.' : 'Orders appear once the server has recorded a sale.'}
              columns={[
                { key: 'n', header: 'Order', sortValue: (o) => o.number, render: (o) => <Link className="link" to={`/orders/${o.id}`} onClick={(e) => e.stopPropagation()}>{o.number}</Link> },
                { key: 'w', header: 'When', sortValue: (o) => o.createdAt, render: (o) => formatDateTime(o.createdAt) },
                { key: 'c', header: 'Customer', sortValue: (o) => o.customerName ?? '', render: (o) => o.customerName ?? <span className="muted">Walk-in</span> },
                { key: 'p', header: 'Payment', render: (o) => {
                  const methods = o.paymentMethods?.length ? o.paymentMethods : [...new Set(o.payments.filter((p) => p.amountMinor > 0).map((p) => p.method))];
                  return methods.map((m) => tenderLabel[m]).join(', ');
                } },
                { key: 's', header: 'Status', render: (o) => <StatusBadge tone={statusTone(o.status)}>{statusLabel(o.status)}</StatusBadge> },
                { key: 't', header: 'Total', align: 'right', sortValue: (o) => o.totalMinor, render: (o) => fmt(o.totalMinor) },
              ]} />
            <div className="list-footer">
              <span>{rows.length} order{rows.length === 1 ? '' : 's'}{orders.hasNextPage ? ' loaded' : ''} · {fmt(total)} total{orders.hasNextPage ? ' · more available' : ''}</span>
              {orders.hasNextPage ? <Button variant="secondary" loading={orders.isFetchingNextPage} onClick={() => void orders.fetchNextPage()}>Load more</Button> : null}
            </div>
          </>
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

const REASONS = ['Customer changed their mind', 'Damaged or faulty', 'Wrong item', 'Price adjustment', 'Other'];

function ReturnDialog({ order, open, onClose, pending }: { order: Order; open: boolean; onClose: () => void; pending:PendingReturn|null }) {
  const { api, workspace, accountId, organizationId, mode, offlineSession } = useSession();
  const saved=useRef<PendingReturn|null>(null);
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [batchQty,setBatchQty]=useState<Record<string,Record<string,number>>>({});
  const [serials,setSerials]=useState<Record<string,string[]>>({});
  const [reason, setReason] = useState(REASONS[0]!);
  const [restock, setRestock] = useState(true);
  const [dispositions,setDispositions]=useState<Record<string,boolean>>({});
  const [manuallyConfirmed, setManuallyConfirmed] = useState(false);
  const [tender, setTender] = useState<TenderMethod>(order.payments.find((p) => p.amountMinor > 0)?.method ?? 'cash');
  const [key, setKey] = useState(newId);
  // Persist the exact payout shift across uncertain network results and safe retries.
  const [asCredit,setAsCredit]=useState(false);
  const [cashShiftId, setCashShiftId] = useState<string | null>(null);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [done, setDone] = useState(false);
  const [reviewOpen,setReviewOpen]=useState(false);
  const [reviewNote,setReviewNote]=useState('');
  const [reviewResolution,setReviewResolution]=useState<'payout_not_made'|'payout_reconciled_outside_storefront'>('payout_not_made');
  const [reviewed,setReviewed]=useState(false);
  useEffect(() => { if (open) { setAsCredit(false);setQty({}); setSerials({});setBatchQty({}); setRestock(true); setDispositions({}); setReason(REASONS[0]!); setTender(order.payments.find(p=>p.amountMinor>0)?.method??'cash'); setError(null); setUnknown(false); setDone(false); setKey(newId()); setCashShiftId(null); setManuallyConfirmed(false); saved.current=null; setReviewOpen(false);setReviewNote('');setReviewed(false); } }, [open]);

  const remaining = (l: OrderLine) => l.quantity - (l.returnedQuantity ?? 0);
  const shown=(l:OrderLine,n:number)=>l.quantityScale&&l.quantityScale>1?`${n/l.quantityScale} ${l.unit??''}`:String(n);
  const selected = order.lines.filter((l) => (qty[l.id] ?? 0) > 0);
  const refundEstimate = selected.reduce((a, l) => a + Math.round(l.totalMinor * (qty[l.id] ?? 0) / l.quantity), 0);
  const recovering=!!pending||unknown;
  const quoteItems=selected.map(l=>({orderItemId:l.id,quantity:qty[l.id]!,restock:dispositions[l.id]??restock,...(l.batches?.length?{batchReturns:Object.entries(batchQty[l.id]??{}).filter(([,quantity])=>quantity>0).map(([id,quantity])=>({id,quantity}))}:{}),...(serials[l.id]?.length?{serialItemIds:serials[l.id]}:{})}));
  const quoteQ=useQuery({queryKey:['return-quote',accountId,organizationId,order.id,quoteItems],enabled:open&&mode==='live'&&!recovering&&!done&&!offlineSession&&quoteItems.length>0,queryFn:({signal})=>fetchReturnQuote(order.id,quoteItems,signal),retry:false,staleTime:0,gcTime:0,refetchOnWindowFocus:false});
  const quote=quoteQ.data,quoteReady=mode==='demo'||!!quote&&!quoteQ.isFetching&&!quoteQ.isError;
  const needsCash=mode==='demo'?tender==='cash':!asCredit&&!!quote?.payouts.some(p=>p.method==='cash');
  const needsAttestation=mode==='demo'?tender!=='cash':!asCredit&&!!quote?.payouts.some(p=>p.method!=='cash'&&p.method!=='store_credit');
  useEffect(()=>setManuallyConfirmed(false),[quoteQ.dataUpdatedAt]);
  const mutation = useMutation({
    mutationFn: async () => {
      if(mode==='live'){
        if(offlineSession)throw new StorefrontApiError('REFUND_OFFLINE','Reconnect and sign in before recording a return.',422);
        const verified=await api.me();
        if(verified.user.id!==accountId||verified.organization?.id!==organizationId)throw new StorefrontApiError('REFUND_SCOPE_CHANGED','Sign in to the original business and operator.',403);
        const existing=await offlineDB.pendingReturns.get(pendingReturnKey(accountId,organizationId,order.id));
        if(existing){
          if(isPendingExchange(existing))throw Error('Recover the saved exchange before starting a refund.');
          saved.current=existing;setUnknown(true);
          const original=JSON.parse(existing.bodyJson) as ReturnBody;
          if(original.idempotencyKey!==existing.idempotencyKey)throw new StorefrontApiError('RETURN_JOURNAL_CORRUPT','Saved refund reference is inconsistent. Do not issue another refund.',409);
          const result=await api.returnOrder(order.id,original);
          await finishPendingReturn(existing).catch(()=>undefined);return result;
        }
        if(pending||unknown||saved.current)throw new StorefrontApiError('RETURN_ALREADY_RECOVERED','Original refund is no longer pending. Reload the order before any new return.',409);
      }
      if(!quoteReady||mode==='live'&&!quote)throw Error('Verify the original-tender quote first.');
      let registerSessionId = cashShiftId;
      if (needsCash && !registerSessionId) {
        if (!workspace.registerId) throw new Error('Select a register and open a shift before refunding cash.');
        const active = await api.activeSession(workspace.registerId);
        if (!active) throw new Error('Open a register shift before issuing a cash refund.');
        registerSessionId = active.id;
        setCashShiftId(registerSessionId);
      }
      const body:ReturnBody={idempotencyKey:key,registerSessionId:registerSessionId??undefined,reason,restock,refundTender:asCredit?'store_credit':tender,attestedByCashier:needsAttestation?manuallyConfirmed:undefined,lines:quoteItems.map(({orderItemId,...line})=>({orderLineId:orderItemId,...line})),...(mode==='live'&&quote?{expectedRefundMinor:quote.amountMinor,expectedPayouts:asCredit?undefined:quote.payouts}:{})};
      if(mode==='live'){
        const row=await putPendingReturn({accountId,organizationId},order,body);saved.current=row;
        const result=await api.returnOrder(order.id,body);
        await finishPendingReturn(row).catch(()=>undefined);return result;
      }
      return api.returnOrder(order.id,body);
    },
    onSuccess: () => { setUnknown(false); setDone(true); void qc.invalidateQueries({queryKey:['wallet']}); void qc.invalidateQueries({ queryKey: ['order', order.id] }); void qc.invalidateQueries({ queryKey: ['orders'] }); void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['report'] }); },
    onError: (e) => {
      setError(describeError(e));
      if (saved.current||pending||(mode==='demo'&&isOutcomeUnknown(e))) setUnknown(true); // keep the SAME key so a retry cannot refund twice
      else if(!unknown) { setKey(newId()); setCashShiftId(null); }
    },
  });

  const review=useMutation({mutationFn:async()=>{
    const row=pending??saved.current;
    if(!row||offlineSession||mode!=='live')throw Error('No live saved refund to review.');
    const verified=await api.me();if(verified.user.id!==accountId||verified.organization?.id!==organizationId)throw Error('Refund operator changed.');
    await reviewReturn(order.id,{idempotencyKey:row.idempotencyKey,resolution:reviewResolution,note:reviewNote.trim()});
    await finishPendingReturn(row);return true;
  },onSuccess:()=>{setReviewed(true);setDone(true);setUnknown(false);setReviewOpen(false);},onError:e=>setError(describeError(e))});
  return (
    <Dialog wide open={open} onClose={onClose} title={`Return items — ${order.number}`} dismissible={!mutation.isPending&&!review.isPending&&(mode==='live'||!unknown)}
      footer={done ? <Button onClick={onClose}>Done</Button> : <><Button variant="secondary" onClick={onClose} disabled={mutation.isPending||review.isPending||(mode==='demo'&&unknown)}>{recovering&&mode==='live'?'Close (keep saved refund)':'Cancel'}</Button><Button variant="danger" loading={mutation.isPending} disabled={review.isPending||reviewOpen||(!recovering&&(selected.length===0||!quoteReady||(needsAttestation&&!manuallyConfirmed)))} onClick={() => mutation.mutate()}>{recovering ? 'Retry safely' : mode==='live'&&quoteReady&&quote?(asCredit?`Issue ${fmt(quote.amountMinor)} credit`:`Refund ${fmt(quote.amountMinor)}`):mode==='live'?'Verify refund quote':`Refund ~${fmt(refundEstimate)}`}</Button></>}>
      {done ? <Banner tone="success" title={reviewed?'Refund recovery review recorded':'Return recorded by the server.'} role="status">{reviewed?'The original reference is fenced. This review made no stock or money changes.':asCredit?'Store credit issued to the original customer. No separate payout is needed.':'The order status and stock have been updated.'}</Banner> : (
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          {recovering&&mode==='live'?<Banner tone="warn" title="Saved refund · do not pay out again">Retry sends only the original request and reference {pending?.idempotencyKey??saved.current?.idempotencyKey??key}. If the server rejects recovery, contact the manager to reconcile the original payout; do not create a second refund.</Banner>:null}
          {recovering&&mode==='live'&&(pending||saved.current)?<div className="stack"><Button variant="secondary" disabled={mutation.isPending||review.isPending} onClick={()=>setReviewOpen(!reviewOpen)}>{reviewOpen?'Cancel review':'Manager reconciliation'}</Button>{reviewOpen?<><Banner tone="warn" title="Verify the actual payout first">This review permanently blocks the original refund reference. It does not move money, restock items, or alter reported sales. If the refund was already recorded, recover it instead.</Banner><Field label="Verified outcome"><Select value={reviewResolution} disabled={review.isPending} onChange={e=>setReviewResolution(e.target.value as typeof reviewResolution)}><option value="payout_not_made">No payout was made</option><option value="payout_reconciled_outside_storefront">Payout reconciled outside Storefront</option></Select></Field><Field label="Reconciliation evidence"><Input value={reviewNote} maxLength={600} disabled={review.isPending} onChange={e=>setReviewNote(e.target.value)}/></Field><Button variant="danger" disabled={reviewNote.trim().length<12||review.isPending} loading={review.isPending} onClick={()=>review.mutate()}>Record manager decision</Button></>:null}</div>:null}
          <ul className="list">{order.lines.map((l) => {
            const eligible = l.serials?.filter((serial) => serial.status === 'sold') ?? [];
            return <li key={l.id}><div><strong>{l.name}</strong><small style={{ display: 'block' }}>{shown(l,l.quantity)} sold{l.returnedQuantity ? ` · ${shown(l,l.returnedQuantity)} already returned` : ''} · {fmt(l.totalMinor)}</small>
              {eligible.length ? <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>{eligible.map((serial) => {
                const checked=(serials[l.id]??[]).includes(serial.id);
                return <Checkbox key={serial.id} checked={checked} disabled={recovering||mutation.isPending} label={`${serial.kind.toUpperCase()} ${serial.identifier}`} onChange={(e)=>{
                  const next=e.target.checked?[...(serials[l.id]??[]),serial.id]:(serials[l.id]??[]).filter(id=>id!==serial.id);
                  setSerials({...serials,[l.id]:next}); setQty({...qty,[l.id]:next.length});
                }}/>;})}</div>:null}</div>
              {l.batches?.map(b=><Field key={b.id} label={'Batch '+b.batchNumber+' · '+(b.quantity-b.returnedQuantity)+' returnable'}><Input type="number" min={0} max={b.quantity-b.returnedQuantity} step={1} disabled={recovering||mutation.isPending} value={batchQty[l.id]?.[b.id]??0} onChange={ev=>{const next={...batchQty[l.id],[b.id]:Math.max(0,Math.min(b.quantity-b.returnedQuantity,Math.floor(Number(ev.target.value)||0)))};setBatchQty({...batchQty,[l.id]:next});setQty({...qty,[l.id]:Object.values(next).reduce((sum,n)=>sum+n,0)});}}/></Field>)}
              <Field label={`Return qty${(l.quantityScale??1)>1?` (${l.unit})`:``}`}><Input type="number" min={0} max={remaining(l)/(l.quantityScale??1)} step={1/(l.quantityScale??1)} disabled={remaining(l) === 0 || recovering || mutation.isPending || Boolean(l.serials?.length||l.batches?.length)} value={(qty[l.id]??0)/(l.quantityScale??1)} onChange={e=>setQty({...qty,[l.id]:Math.max(0,Math.min(remaining(l),Math.round((Number(e.target.value)||0)*(l.quantityScale??1))))})} style={{ width: 100 }} /></Field>
              {(qty[l.id]??0)>0?<Checkbox checked={dispositions[l.id]??restock} onChange={e=>setDispositions(d=>({...d,[l.id]:e.target.checked}))} label={`Restock ${l.name}`} disabled={recovering||mutation.isPending}/>:null}</li>;})}</ul>
          <div className="sf-form-grid">
            <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)} disabled={recovering||mutation.isPending}>{REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
            {mode==='demo'?<Field label="Refund method" hint="Card and UPI refunds are recorded manually; Storefront does not move money."><Select value={tender} onChange={(e) => setTender(e.target.value as TenderMethod)} disabled={recovering||mutation.isPending}>{(['cash', 'external_card', 'manual_upi'] as const).map((m) => <option key={m} value={m}>{tenderLabel[m]}</option>)}</Select></Field>:<Field label="Refund method">{recovering?<span>Saved refund instructions</span>:order.customerId?<Select disabled={mutation.isPending} value={asCredit?'credit':'original'} onChange={e=>{setAsCredit(e.target.value==='credit');setManuallyConfirmed(false);setCashShiftId(null);}}>
              <option value="original">Original payment methods</option>
              <option value="credit">Store credit · {order.customerName||'Original customer'}</option>
            </Select>:<span>Original payment methods (server allocated)</span>}</Field>}
          </div>
          {mode==='live'&&!recovering&&selected.length>0?<>{quoteQ.isError?<Banner tone="danger" title="Refund quote unavailable" actions={<Button size="sm" onClick={()=>void quoteQ.refetch()}>Retry quote</Button>}>{describeError(quoteQ.error).message}</Banner>:!quoteReady?<p role="status">Verifying refund amount and original tender balances…</p>:quote?<Panel title="Verified payout"><ul className="list">{(asCredit?[{method:'store_credit' as const,amountMinor:quote.amountMinor}]:quote.payouts).map(p=><li key={p.method}><span>{tenderLabel[p.method]}</span><strong>{fmt(p.amountMinor)}</strong></li>)}{quote.roundingMinor!==0?<li><span>Rounding adjustment</span><span>{fmt(quote.roundingMinor)}</span></li>:null}<li><strong>Total refund</strong><strong>{fmt(quote.amountMinor)}</strong></li></ul><small>{asCredit?'Credit goes to the original customer. Do not issue cash or a separate refund.':'Complete card and UPI refunds manually. Do not repeat a payout during recovery.'}</small></Panel>:null}</>:null}
          {needsAttestation ? <Checkbox checked={manuallyConfirmed} onChange={(event) => setManuallyConfirmed(event.target.checked)} disabled={recovering||mutation.isPending} label="I confirm this card/UPI refund was completed outside Storefront. Storefront does not transfer or verify the money." /> : null}
          <Checkbox checked={restock} onChange={(e) => {setRestock(e.target.checked);setDispositions({});}} label="Return items to stock (uncheck for damaged goods)" disabled={recovering||mutation.isPending} />
        </div>
      )}
    </Dialog>
  );
}

export function OrderDetail() {
  const { id = '' } = useParams();
  const { api, can, accountId, organizationId, mode } = useSession();
  const pendingRow=useLiveQuery(()=>mode==='live'?offlineDB.pendingReturns.get(pendingReturnKey(accountId,organizationId,id)).then(r=>r??null):Promise.resolve(null),[accountId,organizationId,id,mode],null as PendingReturn|null);
  const pending=pendingRow?.key===pendingReturnKey(accountId,organizationId,id)&&mode==='live'?pendingRow:null;
  const { fmt } = useMoney();
  const order = useQuery({ queryKey: ['order', id], queryFn: () => api.getOrder(id) });
  const receipt = useQuery({ queryKey: ['receipt', id, order.data?.status, order.data?.payments.length], enabled: false, queryFn: () => api.getReceipt(id) });
  const [rcpt, setRcpt] = useState(false);
  const [ret, setRet] = useState(false);
  const [exchange,setExchange]=useState(false);
  const exchangePending=isPendingExchange(pending);
  const links=useQuery({queryKey:['exchanges',id],queryFn:()=>exchangeApi.links(id),enabled:mode==='live'&&can('sales:read')&&!!id,retry:false});
  const labelOf = useLineLabels(order.data?.lines ?? []);

  return (
    <div className="page">
      <Link to="/orders" className="link row" style={{ gap: 6 }}><ArrowLeft size={16} aria-hidden />All orders</Link>
      <QueryBoundary query={order}>{(o) => {
        const fullyReturned = o.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity);
        return (
          <>
            <PageHead art="printer" eyebrow={formatDateTime(o.createdAt)} title={`Order ${o.number}`} subtitle={<><StatusBadge tone={statusTone(o.status)}>{statusLabel(o.status)}</StatusBadge> {o.customerName ? `· ${o.customerName}` : '· Walk-in customer'}{o.cashier ? ` · cashier ${o.cashier}` : ''}</>}
              actions={<><Button variant="secondary" icon={<Printer size={18} aria-hidden />} onClick={async () => { await receipt.refetch(); setRcpt(true); }} loading={receipt.isFetching}>Receipt</Button>
                {can('sales:refund')&&!exchangePending ? <Button variant="secondary" icon={<RotateCcw size={18} aria-hidden />} disabled={fullyReturned&&!pending} onClick={() => setRet(true)}>{pending?'Recover refund':'Return items'}</Button> : null}{mode==='live'&&can('sales:refund')&&can('sales:create')&&(!pending||exchangePending)?<Button variant="secondary" disabled={fullyReturned&&!exchangePending} onClick={()=>setExchange(true)}>{exchangePending?'Recover exchange':'Exchange items'}</Button>:null}</>} />
            {receipt.isError ? <ErrorPanel error={receipt.error} /> : null}
            <div className="grid-2">
              <Panel title="Items" flush>
                <DataGrid<OrderLine> caption="Order lines" rows={o.lines} rowKey={(l) => l.id} columns={[
                  { key: 'n', header: 'Item', render: (l) => <><span className="cell-strong">{labelOf(l).name}</span><span className="cell-sub">{labelOf(l).sku}</span>{l.bundleComponents?.length?<span className="cell-sub">{l.bundleComponents.map(c=>`${c.quantityPerBundle}× ${c.productName}`).join(' · ')}</span>:null}</> },
                  { key: 'q', header: 'Qty', align: 'right', render: (l) => <>{l.quantityScale&&l.quantityScale>1?`${l.quantity/l.quantityScale} ${l.unit??''}`:l.quantity}{l.returnedQuantity ? <span className="cell-sub">{l.quantityScale&&l.quantityScale>1?`${l.returnedQuantity/l.quantityScale} ${l.unit??''}`:l.returnedQuantity} returned</span> : null}</> },
                  { key: 'u', header: 'Unit', align: 'right', render: (l) => fmt(l.unitPriceMinor) },
                  { key: 't', header: 'Total', align: 'right', render: (l) => fmt(l.totalMinor) },
                ]} />
              </Panel>
              <div className="stack">
                <Panel title="Totals"><ul className="list"><li><span>Subtotal</span><span className="mono">{fmt(o.subtotalMinor)}</span></li>{o.discountMinor ? <li><span>Discount</span><span className="mono">−{fmt(o.discountMinor)}</span></li> : null}<li><span>Tax</span><span className="mono">{fmt(o.taxMinor)}</span></li>{o.roundingMinor ? <li><span>Rounding</span><span className="mono">{o.roundingMinor > 0 ? '+' : '−'}{fmt(Math.abs(o.roundingMinor))}</span></li> : null}<li><strong>Total</strong><strong className="mono">{fmt(o.totalMinor)}</strong></li></ul></Panel>
                {o.loyaltyBalance!=null&&<Panel title="Customer balance at purchase">
                  <div className="wallet-row">Remaining credit <strong>{fmt(o.storeCreditBalanceMinor??0)}</strong></div>
                  <div className="wallet-row">Loyalty points <strong>{o.loyaltyBalance.toLocaleString()}</strong></div>
                  <small>{o.loyaltyEarnedPoints} earned · {o.loyaltyRedeemedPoints} redeemed</small>
                </Panel>}
                <Panel title="Payments"><ul className="list">{o.payments.map((p) => <li key={p.id}><span>{p.amountMinor < 0 ? 'Refund · ' : ''}{tenderLabel[p.method]}{p.reference ? <small style={{ display: 'block' }}>Ref: {p.reference}</small> : null}{p.confirmedBy === 'cashier' && p.method !== 'cash' && p.method !== 'store_credit' ? <small style={{ display: 'block' }}>Confirmed manually by cashier</small> : null}</span><span className="mono">{fmt(p.amountMinor)}</span></li>)}</ul></Panel>
              </div>
            </div>
            {links.data?.length?<Panel title="Linked exchanges"><ul className="list">{links.data.map(e=><li key={e.id}><span>{e.originalOrderId===o.id?'Replacement sale':'Original sale'}</span><Link to={'/orders/'+(e.originalOrderId===o.id?e.replacementOrderId:e.originalOrderId)}>{e.originalOrderId===o.id?e.replacementOrderNumber:e.originalOrderNumber}</Link></li>)}</ul></Panel>:null}
            <ReturnDialog order={o} open={ret&&!exchangePending} pending={exchangePending?null:pending} onClose={() => setRet(false)} />
            <ExchangeDialog order={o} open={exchange} pending={exchangePending?pending:null} onClose={()=>setExchange(false)} />
            <Dialog wide open={rcpt && !!receipt.data} onClose={() => setRcpt(false)} title="Receipt" footer={<Button onClick={() => setRcpt(false)}>Close</Button>}>{receipt.data ? <ReceiptActions receipt={receipt.data} /> : null}</Dialog>
          </>
        );
      }}</QueryBoundary>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, RotateCcw, Search } from 'lucide-react';
import { Banner, Button, Checkbox, DataGrid, Dialog, Field, Input, Panel, Select, SearchInput, StatusBadge, type Tone } from '@storefront/ui';
import type { Order, OrderLine, TenderMethod } from '../../api';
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

export const statusTone = (s: Order['status']): Tone => s === 'completed' ? 'success' : s === 'partially_returned' ? 'warn' : s === 'returned' || s === 'voided' ? 'danger' : 'info';
const statusLabel = (s: Order['status']) => s.replace('_', ' ');

export function Orders() {
  const { api, workspace } = useSession();
  const { fmt } = useMoney();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const lookup = params.get('lookup') === '1';
  const storeId = workspace.storeId;
  const [from, setFrom] = useState(isoDay(addDays(new Date(), -29)));
  const [to, setTo] = useState(isoDay(new Date()));
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (lookup) searchRef.current?.focus(); }, [lookup]);
  const orders = useQuery({ queryKey: ['orders', storeId, from, to, q, status], enabled: !!storeId, queryFn: () => api.listOrders({ storeId: storeId!, from, to, search: q.trim() || undefined, status }) });
  const rows = useMemo(() => (orders.data ?? [])
    .filter((o) => (status === 'all' || o.status === status) && (!q.trim() || `${o.number} ${o.customerName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [orders.data, q, status]);

  return (
    <div className="page">
      <PageHead title="Sales & orders" subtitle={lookup ? 'Find the original sale, then choose Return items.' : 'Every sale recorded by the server for this store.'} />
      {lookup ? <Banner tone="info" title="Returns.">Search by receipt number or customer, open the sale and choose “Return items”.</Banner> : null}
      <Panel flush>
        <div className="toolbar">
          <SearchInput ref={searchRef} className="grow" icon={<Search size={18} aria-hidden />} aria-label="Search orders by number or customer" placeholder="Search receipt number or customer" value={q} onChange={(e) => setQ(e.target.value)} />
          <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All</option><option value="completed">Completed</option><option value="partially_returned">Partially returned</option><option value="returned">Returned</option></Select></Field>
        </div>
        <QueryBoundary query={orders} rows={6} label="Loading orders">{() => (
          <DataGrid<Order> caption="Orders" rows={rows} rowKey={(o) => o.id} initialSort={{ key: 'w', dir: 'desc' }} onRowActivate={(o) => navigate(`/orders/${o.id}`)}
            emptyTitle={q ? 'No matching orders' : 'No orders in this range'} emptyBody="Orders appear once the server has recorded a sale."
            footer={<span>{rows.length} order{rows.length === 1 ? '' : 's'}</span>}
            columns={[
              { key: 'n', header: 'Order', sortValue: (o) => o.number, render: (o) => <Link className="link" to={`/orders/${o.id}`} onClick={(e) => e.stopPropagation()}>{o.number}</Link> },
              { key: 'w', header: 'When', sortValue: (o) => o.createdAt, render: (o) => formatDateTime(o.createdAt) },
              { key: 'c', header: 'Customer', render: (o) => o.customerName ?? <span className="muted">Walk-in</span> },
              { key: 'p', header: 'Payment', render: (o) => {
                const methods = o.paymentMethods?.length ? o.paymentMethods : [...new Set(o.payments.filter((p) => p.amountMinor > 0).map((p) => p.method))];
                return methods.map((m) => tenderLabel[m]).join(', ');
              } },
              { key: 's', header: 'Status', render: (o) => <StatusBadge tone={statusTone(o.status)}>{statusLabel(o.status)}</StatusBadge> },
              { key: 't', header: 'Total', align: 'right', sortValue: (o) => o.totalMinor, render: (o) => fmt(o.totalMinor) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

const REASONS = ['Customer changed their mind', 'Damaged or faulty', 'Wrong item', 'Price adjustment', 'Other'];

function ReturnDialog({ order, open, onClose }: { order: Order; open: boolean; onClose: () => void }) {
  const { api, workspace } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState(REASONS[0]!);
  const [restock, setRestock] = useState(true);
  const [dispositions,setDispositions]=useState<Record<string,boolean>>({});
  const [manuallyConfirmed, setManuallyConfirmed] = useState(false);
  const [tender, setTender] = useState<TenderMethod>(order.payments.find((p) => p.amountMinor > 0)?.method ?? 'cash');
  const [key, setKey] = useState(newId);
  // Persist the exact payout shift across uncertain network results and safe retries.
  const [cashShiftId, setCashShiftId] = useState<string | null>(null);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { if (open) { setQty({}); setRestock(true); setDispositions({}); setReason(REASONS[0]!); setTender(order.payments.find(p=>p.amountMinor>0)?.method??'cash'); setError(null); setUnknown(false); setDone(false); setKey(newId()); setCashShiftId(null); setManuallyConfirmed(false); } }, [open]);

  const remaining = (l: OrderLine) => l.quantity - (l.returnedQuantity ?? 0);
  const selected = order.lines.filter((l) => (qty[l.id] ?? 0) > 0);
  const refundEstimate = selected.reduce((a, l) => a + Math.round(l.totalMinor * (qty[l.id] ?? 0) / l.quantity), 0);
  const mutation = useMutation({
    mutationFn: async () => {
      let registerSessionId = cashShiftId;
      if (tender === 'cash' && !registerSessionId) {
        if (!workspace.registerId) throw new Error('Select a register and open a shift before refunding cash.');
        const active = await api.activeSession(workspace.registerId);
        if (!active) throw new Error('Open a register shift before issuing a cash refund.');
        registerSessionId = active.id;
        setCashShiftId(registerSessionId);
      }
      return api.returnOrder(order.id, { idempotencyKey: key, registerSessionId: registerSessionId ?? undefined,
        reason, restock, refundTender: tender, attestedByCashier:tender==='cash'?undefined:manuallyConfirmed, lines: selected.map((l) => ({ orderLineId: l.id, quantity: qty[l.id]!, restock: dispositions[l.id]??restock })) });
    },
    onSuccess: () => { setUnknown(false); setDone(true); void qc.invalidateQueries({ queryKey: ['order', order.id] }); void qc.invalidateQueries({ queryKey: ['orders'] }); void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['report'] }); },
    onError: (e) => {
      setError(describeError(e));
      if (isOutcomeUnknown(e)) setUnknown(true); // keep the SAME key so a retry cannot refund twice
      else if(!unknown) { setKey(newId()); setCashShiftId(null); }
    },
  });

  return (
    <Dialog wide open={open} onClose={onClose} title={`Return items — ${order.number}`} dismissible={!mutation.isPending&&!unknown}
      footer={done ? <Button onClick={onClose}>Done</Button> : <><Button variant="secondary" onClick={onClose} disabled={mutation.isPending||unknown}>Cancel</Button><Button variant="danger" loading={mutation.isPending} disabled={selected.length === 0 || (tender !== 'cash' && !manuallyConfirmed)} onClick={() => mutation.mutate()}>{unknown ? 'Retry safely' : `Refund ~${fmt(refundEstimate)}`}</Button></>}>
      {done ? <Banner tone="success" title="Return recorded by the server." role="status">The order status and stock have been updated.</Banner> : (
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{unknown ? 'We could not confirm whether the refund was recorded. Retrying is safe: it uses the same reference.' : error.message}</Banner> : null}
          <ul className="list">{order.lines.map((l) => (
            <li key={l.id}><div><strong>{l.name}</strong><small style={{ display: 'block' }}>{l.quantity} sold{l.returnedQuantity ? ` · ${l.returnedQuantity} already returned` : ''} · {fmt(l.totalMinor)}</small></div>
              <Field label="Return qty"><Input type="number" min={0} max={remaining(l)} step={1} disabled={remaining(l) === 0 || unknown || mutation.isPending} value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Math.max(0, Math.min(remaining(l), Math.floor(Number(e.target.value) || 0))) })} style={{ width: 100 }} /></Field>{(qty[l.id]??0)>0?<Checkbox checked={dispositions[l.id]??restock} onChange={e=>setDispositions(d=>({...d,[l.id]:e.target.checked}))} label={`Restock ${l.name}`} disabled={unknown||mutation.isPending}/>:null}</li>))}</ul>
          <div className="sf-form-grid">
            <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)} disabled={unknown||mutation.isPending}>{REASONS.map((r) => <option key={r}>{r}</option>)}</Select></Field>
            <Field label="Refund method" hint="Card and UPI refunds are recorded manually; Storefront does not move money."><Select value={tender} onChange={(e) => setTender(e.target.value as TenderMethod)} disabled={unknown||mutation.isPending}>{(['cash', 'external_card', 'manual_upi'] as const).map((m) => <option key={m} value={m}>{tenderLabel[m]}</option>)}</Select></Field>
          </div>
          {tender !== 'cash' ? <Checkbox checked={manuallyConfirmed} onChange={(event) => setManuallyConfirmed(event.target.checked)} disabled={unknown||mutation.isPending} label="I confirm this card/UPI refund was completed outside Storefront. Storefront does not transfer or verify the money." /> : null}
          <Checkbox checked={restock} onChange={(e) => {setRestock(e.target.checked);setDispositions({});}} label="Return items to stock (uncheck for damaged goods)" disabled={unknown||mutation.isPending} />
        </div>
      )}
    </Dialog>
  );
}

export function OrderDetail() {
  const { id = '' } = useParams();
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const order = useQuery({ queryKey: ['order', id], queryFn: () => api.getOrder(id) });
  const receipt = useQuery({ queryKey: ['receipt', id, order.data?.status, order.data?.payments.length], enabled: false, queryFn: () => api.getReceipt(id) });
  const [rcpt, setRcpt] = useState(false);
  const [ret, setRet] = useState(false);
  const labelOf = useLineLabels(order.data?.lines ?? []);

  return (
    <div className="page">
      <Link to="/orders" className="link row" style={{ gap: 6 }}><ArrowLeft size={16} aria-hidden />All orders</Link>
      <QueryBoundary query={order}>{(o) => {
        const fullyReturned = o.lines.every((l) => (l.returnedQuantity ?? 0) >= l.quantity);
        return (
          <>
            <PageHead eyebrow={formatDateTime(o.createdAt)} title={`Order ${o.number}`} subtitle={<><StatusBadge tone={statusTone(o.status)}>{statusLabel(o.status)}</StatusBadge> {o.customerName ? `· ${o.customerName}` : '· Walk-in customer'}{o.cashier ? ` · cashier ${o.cashier}` : ''}</>}
              actions={<><Button variant="secondary" icon={<Printer size={18} aria-hidden />} onClick={async () => { await receipt.refetch(); setRcpt(true); }} loading={receipt.isFetching}>Receipt</Button>
                {can('sales:refund') ? <Button variant="secondary" icon={<RotateCcw size={18} aria-hidden />} disabled={fullyReturned} onClick={() => setRet(true)}>Return items</Button> : null}</>} />
            {receipt.isError ? <ErrorPanel error={receipt.error} /> : null}
            <div className="grid-2">
              <Panel title="Items" flush>
                <DataGrid<OrderLine> caption="Order lines" rows={o.lines} rowKey={(l) => l.id} columns={[
                  { key: 'n', header: 'Item', render: (l) => <><span className="cell-strong">{labelOf(l).name}</span><span className="cell-sub">{labelOf(l).sku}</span></> },
                  { key: 'q', header: 'Qty', align: 'right', render: (l) => <>{l.quantity}{l.returnedQuantity ? <span className="cell-sub">{l.returnedQuantity} returned</span> : null}</> },
                  { key: 'u', header: 'Unit', align: 'right', render: (l) => fmt(l.unitPriceMinor) },
                  { key: 't', header: 'Total', align: 'right', render: (l) => fmt(l.totalMinor) },
                ]} />
              </Panel>
              <div className="stack">
                <Panel title="Totals"><ul className="list"><li><span>Subtotal</span><span className="mono">{fmt(o.subtotalMinor)}</span></li>{o.discountMinor ? <li><span>Discount</span><span className="mono">−{fmt(o.discountMinor)}</span></li> : null}<li><span>Tax</span><span className="mono">{fmt(o.taxMinor)}</span></li>{o.roundingMinor ? <li><span>Rounding</span><span className="mono">{o.roundingMinor > 0 ? '+' : '−'}{fmt(Math.abs(o.roundingMinor))}</span></li> : null}<li><strong>Total</strong><strong className="mono">{fmt(o.totalMinor)}</strong></li></ul></Panel>
                <Panel title="Payments"><ul className="list">{o.payments.map((p) => <li key={p.id}><span>{p.amountMinor < 0 ? 'Refund · ' : ''}{tenderLabel[p.method]}{p.reference ? <small style={{ display: 'block' }}>Ref: {p.reference}</small> : null}{p.confirmedBy === 'cashier' && p.method !== 'cash' ? <small style={{ display: 'block' }}>Confirmed manually by cashier</small> : null}</span><span className="mono">{fmt(p.amountMinor)}</span></li>)}</ul></Panel>
              </div>
            </div>
            <ReturnDialog order={o} open={ret} onClose={() => setRet(false)} />
            <Dialog wide open={rcpt && !!receipt.data} onClose={() => setRcpt(false)} title="Receipt" footer={<Button onClick={() => setRcpt(false)}>Close</Button>}>{receipt.data ? <ReceiptActions receipt={receipt.data} /> : null}</Dialog>
          </>
        );
      }}</QueryBoundary>
    </div>
  );
}

import { nestedDialogOpen } from '../register/interaction';
import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Banner, Button, Combobox, DataGrid, Dialog, Field, Input, Panel, Select, StatusBadge, Tabs, useAnnounce, useToast, type Tone } from '@storefront/ui';
import type { LandedAllocationMethod, PurchaseOrderDetail, PurchaseOrderLine, PurchaseOrderStatus, PurchaseOrderSummary, Supplier } from '../../api';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime, newId } from '../../lib/format';
import { parseMajor } from '../../lib/money';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';
import { canScanReceive, receiveScan } from './scan-actions';
import { isOutcomeUnknown } from '../../state/sales-queue';

const tone: Record<PurchaseOrderStatus, Tone> = { ordered: 'info', partial: 'warn', received: 'success', cancelled: 'neutral' };
const label: Record<PurchaseOrderStatus, string> = { ordered: 'Ordered', partial: 'Partly received', received: 'Received', cancelled: 'Cancelled' };

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | 'new'; onClose: () => void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const existing = supplier === 'new' ? null : supplier;
  const [f, setF] = useState({ name: existing?.name ?? '', email: existing?.email ?? '', phone: existing?.phone ?? '' });
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const emailBad = f.email.trim() !== '' && !/^\S+@\S+\.\S+$/.test(f.email.trim());
  const valid = f.name.trim().length >= 2 && !emailBad;
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const body = { name: f.name.trim(), email: f.email.trim() || null, phone: f.phone.trim() || null };
      if (existing) await api.updateSupplier(existing.id, body); else await api.createSupplier(body);
      await qc.invalidateQueries({ queryKey: ['suppliers'] }); toast.show(existing ? 'Supplier updated' : 'Supplier added'); onClose();
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={existing ? 'Edit supplier' : 'New supplier'} dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={save}>Save</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label="Name" required error={f.name && f.name.trim().length < 2 ? 'At least 2 characters' : error?.fieldErrors.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-autofocus /></Field>
        <Field label="Email" error={emailBad ? 'Enter a valid email' : undefined}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

function NewPurchaseOrder({ onClose, onCreated }: { onClose: () => void; onCreated: (po: PurchaseOrderDetail) => void }) {
  const { api, me, workspace } = useSession();
  const { fmt, currency, locale } = useMoney();
  const qc = useQueryClient();
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api.listSuppliers() });
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const [storeId, setStoreId] = useState(workspace.storeId ?? me?.stores[0]?.id ?? '');
  const [supplierId, setSupplierId] = useState('');
  const [variantId, setVariantId] = useState<string | null>(null);
  const [qty, setQty] = useState('1');
  const [cost, setCost] = useState('');
  const [shippingCost, setShippingCost] = useState('');
  const [otherCost, setOtherCost] = useState('');
  const [landedAllocation, setLandedAllocation] = useState<LandedAllocationMethod>('by_value');
  const [lines, setLines] = useState<{ variantId: string; quantity: number; unitCostMinor: number }[]>([]);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const variants = useMemo(() => (products.data ?? []).flatMap((p) => p.variants.map((v) => ({ id: v.id, name: p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name, sku: v.sku }))), [products.data]);
  const nameOf = (id: string) => variants.find((v) => v.id === id)?.name ?? 'Item';
  const n = Math.floor(Number(qty));
  const costMinor = parseMajor(cost || '0', currency, locale);
  const shippingCostMinor = parseMajor(shippingCost || '0', currency, locale);
  const otherCostMinor = parseMajor(otherCost || '0', currency, locale);
  const canAdd = !!variantId && n > 0 && costMinor !== null && !lines.some((l) => l.variantId === variantId);
  const itemsTotal = lines.reduce((a, l) => a + l.quantity * l.unitCostMinor, 0);
  const total = itemsTotal + (shippingCostMinor ?? 0) + (otherCostMinor ?? 0);

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const po = await api.createPurchaseOrder({
        storeId, supplierId,
        shippingCostMinor: shippingCostMinor ?? 0,
        otherCostMinor: otherCostMinor ?? 0,
        landedAllocation,
        items: lines,
      });
      await qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      onCreated(po);
    }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog wide open onClose={onClose} title="New purchase order" description="Order stock from a supplier. Stock increases only when you receive goods." dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!storeId || !supplierId || lines.length === 0 || shippingCostMinor === null || otherCostMinor === null} onClick={submit}>Create order · {fmt(total)}</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        {suppliers.data && suppliers.data.length === 0 ? <Banner tone="info" title="Add a supplier first.">Create a supplier on the Suppliers tab, then come back.</Banner> : null}
        <div className="sf-form-grid">
          <Field label="Deliver to store"><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{(me?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Supplier"><Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">Choose a supplier</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        </div>
        <div className="sf-form-grid">
          <Field label={`Shipping / freight (${currency})`} error={shippingCost && shippingCostMinor === null ? 'Invalid amount' : undefined}><Input inputMode="decimal" placeholder="0" value={shippingCost} onChange={(e) => setShippingCost(e.target.value)} /></Field>
          <Field label={`Duties / other landed (${currency})`} error={otherCost && otherCostMinor === null ? 'Invalid amount' : undefined}><Input inputMode="decimal" placeholder="0" value={otherCost} onChange={(e) => setOtherCost(e.target.value)} /></Field>
          <Field label="Allocate landed cost"><Select value={landedAllocation} onChange={(e) => setLandedAllocation(e.target.value as LandedAllocationMethod)}><option value="by_value">Proportional by value</option><option value="by_quantity">Proportional by quantity</option></Select></Field>
        </div>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: 1, minWidth: 220 }}><Field label="Item"><Combobox label="Item to order" placeholder="Find an item" value={variantId} onChange={setVariantId} options={variants.map((v) => ({ value: v.id, label: v.name, hint: v.sku }))} /></Field></div>
          <Field label="Quantity"><Input inputMode="numeric" style={{ width: 96 }} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
          <Field label={`Unit cost (${currency})`} error={cost && costMinor === null ? 'Invalid amount' : undefined}><Input inputMode="decimal" style={{ width: 120 }} value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
          <Button variant="secondary" icon={<Plus size={18} aria-hidden />} disabled={!canAdd} onClick={() => { setLines((l) => [...l, { variantId: variantId!, quantity: n, unitCostMinor: costMinor! }]); setVariantId(null); setQty('1'); setCost(''); }}>Add</Button>
        </div>
        {lines.length === 0 ? <p className="muted">No items yet.</p> : (
          <ul className="list" aria-label="Order items">{lines.map((l) => <li key={l.variantId}><span>{nameOf(l.variantId)}</span><span className="mono">{l.quantity} × {fmt(l.unitCostMinor)} = {fmt(l.quantity * l.unitCostMinor)} <Button size="sm" variant="ghost" aria-label={`Remove ${nameOf(l.variantId)}`} icon={<Trash2 size={16} aria-hidden />} onClick={() => setLines((ls) => ls.filter((x) => x !== l))} /></span></li>)}</ul>
        )}
      </div>
    </Dialog>
  );
}

function PurchaseOrderDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const po = useQuery({ queryKey: ['purchase-order', id], queryFn: () => api.getPurchaseOrder(id) });
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api.listSuppliers() });
  const [recv, setRecv] = useState<Record<string, string>>({});
  const [key, setKey] = useState(newId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [unknown, setUnknown] = useState(false);
  const writable = can('inventory:write');
  const announce = useAnnounce();
  const recvRef = useRef(recv); recvRef.current = recv;
  const scanReceive = useResolveScan({ onHit: (hit) => {
    const d = po.data;
    if (!d) return;
    const r = receiveScan(d.items, recvRef.current, hit.variant.id, hit.variant.measurementMode === 'weighted');
    if (r.kind === 'not-on-order') { toast.show(`${hit.product.name} is not on this order. Nothing was changed.`, 'danger'); announce(`${hit.product.name} is not on this order.`, true); return; }
    if (r.kind === 'weighed') { const m = `${hit.product.name} is received by weight. Type the quantity on its line.`; toast.show(m, 'danger'); announce(m, true); return; }
    if (r.kind === 'full') { toast.show(`${hit.product.name} is already fully received.`, 'danger'); announce(`${hit.product.name} is already fully received.`, true); return; }
    setRecv(r.recv); announce(`${hit.product.name}: receiving ${r.recv[r.itemId]}.`);
  } });
  // The receiving dialog owns scanning while it is open (modal), so the page behind never reacts.
  useScanHandler({ modal: true, enabled: !!po.data && canScanReceive({ status: po.data.status, writable, unknown, busy }), onScan: (e) => { if (!nestedDialogOpen()) void scanReceive(e.code); } });

  const submit = async (detail: PurchaseOrderDetail) => {
    const items = detail.items.map((l) => ({ itemId: l.id, quantity: Math.floor(Number(recv[l.id] ?? 0)) })).filter((x) => x.quantity > 0);
    setBusy(true); setError(null);
    try {
      await api.receivePurchaseOrder(id, { items }, key);
      setRecv({}); setUnknown(false); setKey(newId());
      await Promise.all([qc.invalidateQueries({ queryKey: ['purchase-order', id] }), qc.invalidateQueries({ queryKey: ['purchase-orders'] }), qc.invalidateQueries({ queryKey: ['inventory'] }), qc.invalidateQueries({ queryKey: ['inventory-full'] }), qc.invalidateQueries({ queryKey: ['movements'] })]);
      toast.show('Goods received into stock.');
    } catch (e) {
      setError(describeError(e));
      if (isOutcomeUnknown(e)) setUnknown(true); else setKey(newId());   // unknown outcome: keep the SAME key so a retry cannot double-receive
    } finally { setBusy(false); }
  };

  return (
    <Dialog wide open onClose={onClose} title="Purchase order" dismissible={!busy}
      description={po.data ? `${(suppliers.data ?? []).find((s) => s.id === po.data!.supplierId)?.name ?? 'Supplier'} · ${formatDateTime(po.data.createdAt)}` : undefined}
      footer={<Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button>}>
      <QueryBoundary query={po} rows={4}>{(d) => {
        const open = ['ordered', 'partial'].includes(d.status);
        const selected = d.items.reduce((a, l) => a + Math.floor(Number(recv[l.id] ?? 0)), 0);
        const bad = d.items.some((l) => { const q = Math.floor(Number(recv[l.id] ?? 0)); return !Number.isFinite(q) || q < 0 || q > l.quantity - l.receivedQuantity; });
        const extraCost = (d.shippingCostMinor ?? 0) + (d.otherCostMinor ?? 0);
        const subtotal = d.items.reduce((a, l) => a + l.quantity * l.unitCostMinor, 0);
        return (
          <div className="stack">
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              <StatusBadge tone={tone[d.status]}>{label[d.status]}</StatusBadge>
              <span className="muted">Subtotal {fmt(subtotal)}</span>
              {extraCost > 0 ? <span className="muted">Landed +{fmt(extraCost)} ({d.landedAllocation === 'by_quantity' ? 'by qty' : 'by value'})</span> : null}
              <strong className="mono">Total {fmt(subtotal + extraCost)}</strong>
            </div>
            {error ? <Banner tone="danger" title={unknown ? 'Not confirmed — retry is safe.' : error.title}>{unknown ? 'We could not confirm whether the goods were received. Retrying uses the same reference, so stock cannot be added twice.' : error.message}</Banner> : null}
            <DataGrid<PurchaseOrderLine> caption="Order lines" rows={d.items} rowKey={(l) => l.id} columns={[
              { key: 'n', header: 'Item', render: (l) => <span className="cell-strong">{l.name ?? 'Item'}</span> },
              { key: 'o', header: 'Ordered', align: 'right', render: (l) => l.quantity },
              { key: 'r', header: 'Received', align: 'right', render: (l) => l.receivedQuantity },
              { key: 'c', header: 'Unit cost', align: 'right', render: (l) => fmt(l.unitCostMinor) },
              ...(extraCost > 0 ? [{ key: 'lc', header: 'Landed unit', align: 'right' as const, render: (l: PurchaseOrderLine) => fmt(l.landedUnitCostMinor ?? l.unitCostMinor) }] : []),
              ...(open && writable ? [{ key: 'x', header: 'Receive now', align: 'right' as const, render: (l: PurchaseOrderLine) => {
                const remaining = l.quantity - l.receivedQuantity;
                return remaining <= 0 ? <span className="muted">Done</span> : <Input aria-label={`Receive quantity for ${l.name ?? 'item'}`} inputMode="numeric" style={{ width: 90, textAlign: 'right' }} value={recv[l.id] ?? ''} placeholder={`0–${remaining}`} disabled={unknown} onChange={(e) => setRecv({ ...recv, [l.id]: e.target.value })} />;
              } }] : []),
            ]} />
            {open && writable ? (
              <div className="row">
                <Button variant="secondary" disabled={busy || unknown} onClick={() => setRecv(Object.fromEntries(d.items.map((l) => [l.id, String(l.quantity - l.receivedQuantity)])))}>Fill remaining</Button>
                <Button loading={busy} disabled={selected === 0 || bad} onClick={() => void submit(d)}>{unknown ? 'Retry safely' : `Receive ${selected || ''} unit${selected === 1 ? '' : 's'}`}</Button>
                {bad ? <span className="sf-error-text">A quantity is more than what's still outstanding.</span> : null}
              </div>
            ) : !open ? <p className="muted">This order is {label[d.status].toLowerCase()}; nothing more can be received.</p> : <Banner tone="info">Your role can view this order but not receive goods.</Banner>}
          </div>
        );
      }}</QueryBoundary>
    </Dialog>
  );
}

export function Purchasing() {
  const { api, can, me } = useSession();
  const [tab, setTab] = useState('orders');
  const writable = can('inventory:write');
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: () => api.listSuppliers() });
  const orders = useQuery({ queryKey: ['purchase-orders'], queryFn: () => api.listPurchaseOrders() });
  const [supplierDlg, setSupplierDlg] = useState<Supplier | 'new' | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const storeName = (id: string) => me?.stores.find((s) => s.id === id)?.name ?? 'Store';

  return (
    <div className="page">
      <PageHead art="van" title="Purchasing" subtitle="Suppliers and purchase orders. Receiving goods adds to stock and is recorded in the inventory history." />
      <Tabs label="Purchasing sections" value={tab} onChange={setTab} items={[
        { id: 'orders', label: 'Purchase orders', panel: (
          <Panel flush actions={writable ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => setCreating(true)}>New purchase order</Button> : undefined} title="Purchase orders">
            <QueryBoundary query={orders} rows={5}>{(rows) => (
              <DataGrid<PurchaseOrderSummary> caption="Purchase orders" rows={rows} rowKey={(o) => o.id} onRowActivate={(o) => setOpenId(o.id)} emptyTitle="No purchase orders yet" emptyBody={writable ? 'Create one to order stock from a supplier.' : 'Orders created by your team appear here.'}
                columns={[
                  { key: 'w', header: 'Created', sortValue: (o) => o.createdAt, render: (o) => formatDateTime(o.createdAt) },
                  { key: 's', header: 'Supplier', sortValue: (o) => o.supplierName, render: (o) => <span className="cell-strong">{o.supplierName}</span> },
                  { key: 'd', header: 'Deliver to', render: (o) => storeName(o.storeId) },
                  { key: 't', header: 'Status', render: (o) => <StatusBadge tone={tone[o.status]}>{label[o.status]}</StatusBadge> },
                ]} />
            )}</QueryBoundary>
          </Panel>) },
        { id: 'suppliers', label: 'Suppliers', panel: (
          <Panel flush title="Suppliers" actions={writable ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => setSupplierDlg('new')}>Add supplier</Button> : undefined}>
            {suppliers.isError ? <div style={{ padding: 16 }}><ErrorPanel error={suppliers.error} onRetry={() => void suppliers.refetch()} /></div> : (
              <DataGrid<Supplier> caption="Suppliers" rows={suppliers.data} loading={suppliers.isPending} rowKey={(s) => s.id} onRowActivate={writable ? setSupplierDlg : undefined}
                emptyTitle="No suppliers yet" emptyBody={writable ? 'Add the businesses you buy stock from.' : 'Suppliers added by your team appear here.'}
                columns={[
                  { key: 'n', header: 'Name', sortValue: (s) => s.name, render: (s) => <span className="cell-strong">{s.name}</span> },
                  { key: 'e', header: 'Email', render: (s) => s.email ?? '—' },
                  { key: 'p', header: 'Phone', render: (s) => s.phone ?? '—' },
                ]} />
            )}
          </Panel>) },
      ]} />
      {supplierDlg ? <SupplierDialog key={supplierDlg === 'new' ? 'new' : supplierDlg.id} supplier={supplierDlg} onClose={() => setSupplierDlg(null)} /> : null}
      {creating ? <NewPurchaseOrder onClose={() => setCreating(false)} onCreated={(po) => { setCreating(false); setOpenId(po.id); }} /> : null}
      {openId ? <PurchaseOrderDialog id={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

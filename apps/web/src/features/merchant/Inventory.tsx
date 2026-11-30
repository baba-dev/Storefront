import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, ClipboardCheck, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { Banner, Button, Combobox, DataGrid, Dialog, EmptyState, Field, Input, Panel, SearchInput, Select, StatusBadge, Tabs, useToast } from '@storefront/ui';
import type { InventoryItem, InventoryMovement, Transfer } from '../../api';
import { useSession } from '../../state/session';
import { PageHead } from '../../components/PageHead';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime, newId } from '../../lib/format';
import { fuzzySearch } from '../../lib/fuzzy';
import { StorefrontApiError } from '../../lib/api';
import { isOutcomeUnknown } from '../../state/sales-queue';

type Row = { variantId: string; name: string; sku: string; barcode: string | null; onHand: number; threshold: number; track: boolean };
const REASONS = [['received', 'Stock received'], ['damaged', 'Damaged'], ['lost', 'Lost / stolen'], ['correction', 'Count correction'], ['other', 'Other']] as const;

function useRows(storeId: string | null): { rows: Row[]; query: ReturnType<typeof useQuery<InventoryItem[]>>; ready: boolean } {
  const { api } = useSession();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const inv = useQuery({ queryKey: ['inventory-full', storeId], enabled: !!storeId, queryFn: () => api.listInventory(storeId!) });
  const rows = useMemo<Row[]>(() => {
    const stock = new Map((inv.data ?? []).map((i) => [i.variantId, i] as const));
    return (products.data ?? []).flatMap((p) => p.variants.filter((v) => v.trackStock).map((v) => ({
      variantId: v.id, name: p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name, sku: v.sku, barcode: v.barcode ?? null,
      onHand: stock.get(v.id)?.onHand ?? 0, threshold: stock.get(v.id)?.lowStockThreshold ?? 5, track: v.trackStock,
    })));
  }, [products.data, inv.data]);
  return { rows, query: inv, ready: products.isSuccess && inv.isSuccess };
}

function AdjustDialog({ row, storeId, onClose }: { row: Row | null; storeId: string; onClose: () => void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [dir, setDir] = useState<'add' | 'remove'>('add');
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState<string>('received');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(newId);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  if (!row) return null;
  const n = Math.floor(Number(qty));
  const valid = Number.isInteger(n) && n > 0 && n < 1_000_000;
  const delta = dir === 'add' ? n : -n;
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await api.adjustInventory({ storeId, variantId: row.variantId, delta, reason, note: note.trim() || undefined }, key);
      await Promise.all([qc.invalidateQueries({ queryKey: ['inventory-full'] }), qc.invalidateQueries({ queryKey: ['inventory'] }), qc.invalidateQueries({ queryKey: ['movements'] })]);
      toast.show(`Stock updated: ${row.name} ${delta > 0 ? '+' : ''}${delta}`); onClose();
    } catch (e) { setError(describeError(e)); if (!isOutcomeUnknown(e)) setKey(newId()); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Adjust stock — ${row.name}`} description={`Currently ${row.onHand} on hand. Every change is recorded in the audit ledger.`} dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={submit}>Record {valid ? (delta > 0 ? `+${delta}` : delta) : ''}</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <div className="sf-form-grid"><Field label="Change"><Select value={dir} onChange={(e) => { setDir(e.target.value as 'add' | 'remove'); setReason(e.target.value === 'add' ? 'received' : 'damaged'); }}><option value="add">Add stock</option><option value="remove">Remove stock</option></Select></Field>
          <Field label="Quantity" error={qty && !valid ? 'Enter a whole number above 0' : undefined}><Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} data-autofocus /></Field></div>
        <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function StockTab({ storeId }: { storeId: string }) {
  const { can } = useSession();
  const { rows, query } = useRows(storeId);
  const [q, setQ] = useState('');
  const [adjust, setAdjust] = useState<Row | null>(null);
  const [lowOnly, setLowOnly] = useState(false);
  const list = useMemo(() => fuzzySearch(rows.map((r) => ({ ...r, id: r.variantId })), q, 500).filter((r) => !lowOnly || r.onHand <= r.threshold), [rows, q, lowOnly]);
  return (
    <Panel flush>
      <div className="toolbar"><SearchInput className="grow" icon={<Search size={18} aria-hidden />} aria-label="Search stock" placeholder="Search name, SKU or barcode" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant={lowOnly ? 'primary' : 'secondary'} aria-pressed={lowOnly} onClick={() => setLowOnly(!lowOnly)}>Low stock only</Button></div>
      <QueryBoundary query={query} rows={6}>{() => (
        <DataGrid caption="Stock on hand" rows={list} rowKey={(r) => r.variantId} emptyTitle="No stock-tracked products" emptyBody="Turn on “Track stock” for a product to manage its inventory here."
          columns={[
            { key: 'n', header: 'Item', sortValue: (r) => r.name, render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></> },
            { key: 'o', header: 'On hand', align: 'right', sortValue: (r) => r.onHand, render: (r) => r.onHand },
            { key: 's', header: 'Status', render: (r) => r.onHand <= 0 ? <StatusBadge tone="danger">Out of stock</StatusBadge> : r.onHand <= r.threshold ? <StatusBadge tone="warn">Low stock</StatusBadge> : <StatusBadge tone="success">In stock</StatusBadge> },
            { key: 'a', header: 'Actions', align: 'right', render: (r) => can('inventory:write') ? <Button size="sm" variant="secondary" icon={<SlidersHorizontal size={16} aria-hidden />} onClick={() => setAdjust(r)}>Adjust</Button> : <span className="muted">View only</span> },
          ]} />
      )}</QueryBoundary>
      <AdjustDialog row={adjust} storeId={storeId} onClose={() => setAdjust(null)} />
    </Panel>
  );
}

function MovementsTab({ storeId }: { storeId: string }) {
  const { api } = useSession();
  const { rows } = useRows(storeId);
  const [variantId, setVariantId] = useState<string | null>(null);
  const names = new Map(rows.map((r) => [r.variantId, r.name]));
  const q = useQuery({ queryKey: ['movements', storeId, variantId], queryFn: () => api.listMovements(storeId, variantId ?? undefined) });
  return (
    <Panel flush>
      <div className="toolbar"><div className="grow"><Combobox label="Filter by item" placeholder="All items" value={variantId} onChange={setVariantId} options={rows.map((r) => ({ value: r.variantId, label: r.name, hint: r.sku }))} /></div>{variantId ? <Button variant="ghost" onClick={() => setVariantId(null)}>Clear filter</Button> : null}</div>
      <QueryBoundary query={q} rows={6}>{(data) => (
        <DataGrid<InventoryMovement> caption="Stock movements" rows={data} rowKey={(m) => m.id} emptyTitle="No movements yet" emptyBody="Sales, returns, transfers and adjustments appear here."
          columns={[
            { key: 'w', header: 'When', sortValue: (m) => m.createdAt, render: (m) => formatDateTime(m.createdAt) },
            { key: 'i', header: 'Item', render: (m) => names.get(m.variantId) ?? 'Item' },
            { key: 'r', header: 'Reason', render: (m) => <>{m.reason.replace('_', ' ')}{m.reference ? <span className="cell-sub">{m.reference}</span> : null}</> },
            { key: 'a', header: 'Who', render: (m) => m.actor ?? '—' },
            { key: 'd', header: 'Change', align: 'right', sortValue: (m) => m.delta, render: (m) => <strong style={{ color: m.delta < 0 ? 'var(--danger)' : 'var(--success)' }}>{m.delta > 0 ? '+' : ''}{m.delta}</strong> },
          ]} />
      )}</QueryBoundary>
    </Panel>
  );
}

function StocktakeTab({ storeId }: { storeId: string }) {
  const { api, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const { rows, query } = useRows(storeId);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [q, setQ] = useState('');
  const diffs = rows.filter((r) => counts[r.variantId] !== undefined && counts[r.variantId] !== '' && Number.isInteger(Number(counts[r.variantId])) && Number(counts[r.variantId]) >= 0 && Number(counts[r.variantId]) !== r.onHand).map((r) => ({ ...r, counted: Number(counts[r.variantId]), delta: Number(counts[r.variantId]) - r.onHand }));
  const shown = fuzzySearch(rows.map((r) => ({ ...r, id: r.variantId })), q, 500);

  const apply = async () => {
    setBusy(true); const failed: string[] = [];
    for (const d of diffs) { try { await api.adjustInventory({ storeId, variantId: d.variantId, delta: d.delta, reason: 'stocktake', note: 'Stocktake' }, newId()); } catch (e) { failed.push(`${d.name}: ${describeError(e).message}`); } }
    await Promise.all([qc.invalidateQueries({ queryKey: ['inventory-full'] }), qc.invalidateQueries({ queryKey: ['inventory'] }), qc.invalidateQueries({ queryKey: ['movements'] })]);
    setBusy(false); setReview(false);
    if (failed.length) toast.show(`${failed.length} adjustment(s) failed. ${failed[0]}`, 'danger'); else { toast.show(`Stocktake applied: ${diffs.length} adjustment${diffs.length === 1 ? '' : 's'}`); setCounts({}); }
  };
  if (!can('inventory:write')) return <EmptyState title="Stocktake needs inventory permissions">Ask a manager to run a stocktake.</EmptyState>;
  return (
    <Panel flush>
      <div className="toolbar"><SearchInput className="grow" icon={<Search size={18} aria-hidden />} aria-label="Search items to count" placeholder="Find an item to count" value={q} onChange={(e) => setQ(e.target.value)} /><Button icon={<ClipboardCheck size={18} aria-hidden />} disabled={diffs.length === 0} onClick={() => setReview(true)}>Review {diffs.length} difference{diffs.length === 1 ? '' : 's'}</Button></div>
      <QueryBoundary query={query} rows={6}>{() => (
        <DataGrid caption="Stocktake" rows={shown} rowKey={(r) => r.variantId} columns={[
          { key: 'n', header: 'Item', render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></> },
          { key: 'e', header: 'System count', align: 'right', render: (r) => r.onHand },
          { key: 'c', header: 'Counted', align: 'right', render: (r) => <Input aria-label={`Counted quantity for ${r.name}`} inputMode="numeric" style={{ width: 100, textAlign: 'right' }} value={counts[r.variantId] ?? ''} onChange={(e) => setCounts({ ...counts, [r.variantId]: e.target.value })} /> },
          { key: 'd', header: 'Difference', align: 'right', render: (r) => { const c = counts[r.variantId]; if (c === undefined || c === '') return <span className="muted">—</span>; const d = Number(c) - r.onHand; return <strong style={{ color: d === 0 ? undefined : d < 0 ? 'var(--danger)' : 'var(--success)' }}>{Number.isFinite(d) ? (d > 0 ? `+${d}` : d) : '—'}</strong>; } },
        ]} />
      )}</QueryBoundary>
      <Dialog open={review} onClose={() => setReview(false)} title="Apply stocktake?" description="Each difference becomes an audited adjustment." dismissible={!busy}
        footer={<><Button variant="secondary" disabled={busy} onClick={() => setReview(false)}>Back</Button><Button loading={busy} onClick={apply}>Apply {diffs.length}</Button></>}>
        <ul className="list">{diffs.map((d) => <li key={d.variantId}><span>{d.name}</span><span className="mono">{d.onHand} → {d.counted} ({d.delta > 0 ? '+' : ''}{d.delta})</span></li>)}</ul>
      </Dialog>
    </Panel>
  );
}

function TransfersTab({ storeId }: { storeId: string }) {
  const { api, me, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const { rows } = useRows(storeId);
  const [to, setTo] = useState('');
  const [variantId, setVariantId] = useState<string | null>(null);
  const [qty, setQty] = useState('1');
  const [lines, setLines] = useState<{ variantId: string; quantity: number }[]>([]);
  const [key, setKey] = useState(newId);
  const [sent, setSent] = useState<Transfer[]>([]);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const others = (me?.stores ?? []).filter((s) => s.id !== storeId);
  const name = (id: string) => me?.stores.find((s) => s.id === id)?.name ?? 'Store';
  if (!can('inventory:write')) return <EmptyState title="Transfers need inventory permissions">Ask a manager to move stock between stores.</EmptyState>;
  if (others.length === 0) return <EmptyState title="Add a second store to transfer stock">Transfers move stock from this store to another store in your business.</EmptyState>;
  const n = Math.floor(Number(qty));
  const submit = async () => {
    setBusy(true); setError(null);
    try { const t = await api.createTransfer({ fromStoreId: storeId, toStoreId: to, lines }, key); setSent((s) => [t, ...s]); setLines([]); setKey(newId()); await qc.invalidateQueries({ queryKey: ['inventory-full'] }); toast.show('Transfer sent. Stock is in transit.'); }
    catch (e) { setError(describeError(e)); if (!isOutcomeUnknown(e) && !(e instanceof StorefrontApiError && e.status === 0)) setKey(newId()); } finally { setBusy(false); }
  };
  return (
    <div className="grid-2">
      <Panel title="New transfer" description={`From ${name(storeId)}`}>
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Send to"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a store</option>{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: 1, minWidth: 200 }}><Field label="Item"><Combobox label="Item to transfer" placeholder="Find an item" value={variantId} onChange={setVariantId} options={rows.map((r) => ({ value: r.variantId, label: r.name, hint: `${r.sku} · ${r.onHand} here` }))} /></Field></div>
            <Field label="Qty"><Input inputMode="numeric" style={{ width: 90 }} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
            <Button variant="secondary" icon={<Plus size={18} aria-hidden />} disabled={!variantId || !(n > 0)} onClick={() => { setLines((l) => [...l.filter((x) => x.variantId !== variantId), { variantId: variantId!, quantity: n }]); setVariantId(null); setQty('1'); }}>Add</Button>
          </div>
          <ul className="list">{lines.map((l) => <li key={l.variantId}><span>{rows.find((r) => r.variantId === l.variantId)?.name}</span><span className="mono">× {l.quantity} <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x !== l))}>Remove</Button></span></li>)}</ul>
          <Button icon={<ArrowRightLeft size={18} aria-hidden />} loading={busy} disabled={!to || lines.length === 0} onClick={submit}>Send transfer</Button>
        </div>
      </Panel>
      <Panel title="Sent this session" description="Receive at the destination store when goods arrive.">
        {sent.length === 0 ? <p className="muted">Transfers you send appear here. A full transfer list needs a GET /inventory/transfers endpoint (see contract notes).</p> : (
          <ul className="list">{sent.map((t) => <li key={t.id}><div><strong>{name(t.fromStoreId)} → {name(t.toStoreId)}</strong><small style={{ display: 'block' }}>{t.lines.reduce((a, l) => a + l.quantity, 0)} units · {t.id.slice(0, 8)}</small></div>
            {t.status === 'received' ? <StatusBadge tone="success">Received</StatusBadge> : <Button size="sm" onClick={async () => { try { const r = await api.receiveTransfer(t.id); setSent((s) => s.map((x) => (x.id === r.id ? r : x))); await qc.invalidateQueries({ queryKey: ['inventory-full'] }); toast.show('Transfer received'); } catch (e) { toast.show(describeError(e).message, 'danger'); } }}>Mark received</Button>}</li>)}</ul>)}
      </Panel>
    </div>
  );
}

export function Inventory() {
  const { workspace, me } = useSession();
  const [tab, setTab] = useState('stock');
  const storeId = workspace.storeId;
  if (!storeId) return <div className="page"><EmptyState title="Choose a store">Pick a store from the top bar to manage its inventory.</EmptyState></div>;
  return (
    <div className="page">
      <PageHead title="Inventory" subtitle={`Stock levels, history and transfers for ${me?.stores.find((s) => s.id === storeId)?.name ?? 'this store'}.`} />
      <Tabs label="Inventory sections" value={tab} onChange={setTab} items={[
        { id: 'stock', label: 'Stock', panel: <StockTab storeId={storeId} /> },
        { id: 'history', label: 'History', panel: <MovementsTab storeId={storeId} /> },
        { id: 'stocktake', label: 'Stocktake', panel: <StocktakeTab storeId={storeId} /> },
        { id: 'transfers', label: 'Transfers', panel: <TransfersTab storeId={storeId} /> },
      ]} />
    </div>
  );
}

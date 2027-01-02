import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, ClipboardCheck, Download, Package, Plus, Receipt, Search, SlidersHorizontal, Trash2, TrendingUp } from 'lucide-react';
import { Banner, Button, Combobox, DataGrid, Dialog, EmptyState, Field, Input, Panel, SearchInput, Segmented, Select, Stat, StatusBadge, Tabs, useAnnounce, useToast, type Chip } from '@storefront/ui';
import type { InventoryItem, InventoryMovement, Transfer, ValuationRow, ViewFilters } from '../../api';
import { FilterBar } from '../../components/FilterBar';
import { SavedViews } from '../../components/SavedViews';
import { exportTable, majorAmount } from '../../lib/report-csv';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime, newId } from '../../lib/format';
import { downloadCsv, toCsv } from '../../lib/csv';
import { fuzzySearch } from '../../lib/fuzzy';
import { StorefrontApiError } from '../../lib/api';
import { minorDigits, parseMajor } from '../../lib/money';
import { isOutcomeUnknown } from '../../state/sales-queue';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useStockScanFallback } from './useStockScanFallback';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';
import { InventoryCounts } from './InventoryCounts';
import { InventoryReorder } from './InventoryReorder';
import { InventorySerials } from './InventorySerials';
import { InventoryBatches } from './InventoryBatches';
import { InventoryWeighted } from './InventoryWeighted';
import { InventoryBundles } from './InventoryBundles';

type Row = { categoryId?: string | null; variantId: string; name: string; sku: string; barcode: string | null; onHand: number; threshold: number; track: boolean; avgCostMinor?: number; totalCostMinor?: number;measurementMode?:'unit'|'weighted';unit?:string;quantityScale?:number;quantityStep?:number;scalePlu?:string|null };
const REASONS = [['received', 'Stock received'], ['damaged', 'Damaged'], ['lost', 'Lost / stolen'], ['correction', 'Count correction'], ['other', 'Other']] as const;

function useRows(storeId: string | null): { rows: Row[]; query: ReturnType<typeof useQuery<InventoryItem[]>>; ready: boolean } {
  const { api } = useSession();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const inv = useQuery({ queryKey: ['inventory-full', storeId], enabled: !!storeId, queryFn: () => api.listInventory(storeId!) });
  const rows = useMemo<Row[]>(() => {
    const stock = new Map((inv.data ?? []).map((i) => [i.variantId, i] as const));
    return (products.data ?? []).flatMap((p) => p.variants.filter((v) => v.trackStock).map((v) => ({
      categoryId: p.categoryId ?? null, variantId: v.id, name: p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name, sku: v.sku, barcode: v.barcode ?? null,
      onHand: stock.get(v.id)?.onHand ?? 0, threshold: stock.get(v.id)?.lowStockThreshold ?? 5, track: v.trackStock,
      avgCostMinor: stock.get(v.id)?.avgCostMinor, totalCostMinor: stock.get(v.id)?.totalCostMinor,
      measurementMode:v.measurementMode??'unit',unit:v.unit??'pcs',quantityScale:v.quantityScale??1,quantityStep:v.quantityStep??1,scalePlu:v.scalePlu??null,
    })));
  }, [products.data, inv.data]);
  return { rows, query: inv, ready: products.isSuccess && inv.isSuccess };
}

function AdjustDialog({ row, storeId, onClose }: { row: Row | null; storeId: string; onClose: () => void }) {
  const { api, can } = useSession();
  const { currency, locale } = useMoney();
  const digits = minorDigits(currency, locale);
  const qc = useQueryClient();
  const toast = useToast();
  const [dir, setDir] = useState<'add' | 'remove'>('add');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('');
  const [threshold, setThreshold] = useState(row ? String(row.threshold) : '5');
  const [reason, setReason] = useState<string>('received');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(newId);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  if (!row) return null;
  const scale=row.quantityScale??1,step=row.quantityStep??1,weighted=row.measurementMode==='weighted';
  const n = weighted?Math.round(Number(qty)*scale/step)*step:Math.floor(Number(qty));
  const threshNum = Math.floor(Number(threshold));
  const validQty = qty.trim() === '' || (Number.isInteger(n) && n > 0 && n < 100_000_000);
  const validThresh = Number.isInteger(threshNum) && threshNum >= 0 && threshNum < 1_000_000;
  const thresholdChanged = validThresh && threshNum !== row.threshold;
  const hasStockDelta = qty.trim() !== '' && Number.isInteger(n) && n > 0 && n < 1_000_000;
  const unitCostMinor = dir === 'add' && unitCost.trim() !== '' ? parseMajor(unitCost, currency, locale) : undefined;
  const invalidCost = dir === 'add' && unitCost.trim() !== '' && unitCostMinor === null;
  const delta = dir === 'add' ? n : -n;
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (hasStockDelta) {
        await api.adjustInventory({
          storeId, variantId: row.variantId, delta, reason,
          note: note.trim() || undefined,
          ...(unitCostMinor !== undefined && unitCostMinor !== null ? weighted?{unitCostMinor:Math.round(unitCostMinor/scale),totalCostMinor:Math.round(unitCostMinor*n/scale)}:{ unitCostMinor } : {}),
        }, key);
      }
      if (thresholdChanged) {
        await api.updateStockThreshold({ storeId, variantId: row.variantId, lowStockThreshold: threshNum });
      }
      await Promise.all([qc.invalidateQueries({ queryKey: ['inventory-full'] }), qc.invalidateQueries({ queryKey: ['inventory'] }), qc.invalidateQueries({ queryKey: ['movements'] }), qc.invalidateQueries({ queryKey: ['valuation'] })]);
      toast.show(hasStockDelta ? `Stock updated: ${row.name} ${delta > 0 ? '+' : ''}${delta}` : `Low-stock threshold updated for ${row.name}`);
      onClose();
    } catch (e) { setError(describeError(e)); if (!isOutcomeUnknown(e)) setKey(newId()); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Adjust stock — ${row.name}`} description={`Currently ${weighted?`${row.onHand/scale} ${row.unit}`:`${row.onHand} on hand`}. Every change is recorded in the audit ledger.`} dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!validQty || !validThresh || invalidCost || (!hasStockDelta && !thresholdChanged)} onClick={submit}>{hasStockDelta ? `Record ${delta > 0 ? `+${delta}` : delta}` : 'Save threshold'}</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <div className="sf-form-grid"><Field label="Change"><Select value={dir} onChange={(e) => { setDir(e.target.value as 'add' | 'remove'); setReason(e.target.value === 'add' ? 'received' : 'damaged'); }}><option value="add">Add stock</option><option value="remove">Remove stock</option></Select></Field>
          <Field label={weighted?`Quantity (${row.unit})`:'Quantity'} hint="Leave blank to update threshold only" error={qty && !validQty ? `Enter a valid ${weighted?'fractional':'whole'} quantity above 0` : undefined}><Input inputMode={weighted?'decimal':'numeric'} value={qty} onChange={(e) => setQty(e.target.value)} data-autofocus /></Field></div>
        <div className="sf-form-grid">
          <Field label="Reason"><Select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Low-stock alert at" error={!validThresh ? 'Enter 0 or higher' : undefined}><Input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></Field>
        </div>
        {dir === 'add' && can('catalog:price') ? (
          <Field label={`Unit cost (${currency}, optional)`} hint={row.avgCostMinor ? `Blank uses current avg cost (${(row.avgCostMinor / 10 ** digits).toFixed(digits)})` : 'Blank uses catalog reference cost'} error={invalidCost ? 'Invalid unit cost' : undefined}>
            <Input inputMode="decimal" value={unitCost} placeholder={row.avgCostMinor ? (row.avgCostMinor / 10 ** digits).toFixed(digits) : '0'} onChange={(e) => setUnitCost(e.target.value)} />
          </Field>
        ) : null}
        <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

type StockFilter = 'all' | 'out' | 'low' | 'in';
const stockState = (r: Row): Exclude<StockFilter, 'all'> => (r.onHand <= 0 ? 'out' : r.onHand <= r.threshold ? 'low' : 'in');
const STOCK_LABEL: Record<Exclude<StockFilter, 'all'>, string> = { out: 'Out of stock', low: 'Low stock', in: 'In stock' };

function StockTab({ storeId }: { storeId: string }) {
  const { api, can } = useSession();
  const { fmt, currency, locale } = useMoney();
  const { rows, query } = useRows(storeId);
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories(), staleTime: 60_000 });
  const catName = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.name])), [categories.data]);
  const [q, setQ] = useState('');
  const [adjust, setAdjust] = useState<Row | null>(null);
  const [state, setState] = useState<StockFilter>('all');
  const [cat, setCat] = useState('');
  const [viewName, setViewName] = useState<string | null>(null);
  const showCost = can('reports:read') || can('catalog:price');
  const touch = (fn: () => void) => { setViewName(null); fn(); };
  const list = useMemo(() => fuzzySearch(rows.map((r) => ({ ...r, id: r.variantId })), q, 500)
    .filter((r) => (state === 'all' || stockState(r) === state) && (!cat || (cat === '__none' ? !r.categoryId : r.categoryId === cat))), [rows, q, state, cat]);
  const counts = useMemo(() => ({ out: rows.filter((r) => stockState(r) === 'out').length, low: rows.filter((r) => stockState(r) === 'low').length }), [rows]);
  const toast = useToast();
  const announce = useAnnounce();
  // A scan narrows the list to that item (and says so), so the row to adjust is the only one on screen.
  const scan = useResolveScan({ onHit: (hit) => {
    const row = rows.find((r) => r.variantId === hit.variant.id);
    if (!row) { toast.show(`${hit.product.name} does not track stock.`, 'danger'); announce(`${hit.product.name} does not track stock.`, true); return; }
    setState('all'); setCat(''); setQ(row.sku); announce(`Showing ${row.name}.`);
  } });
  useScanHandler({ onScan: (e) => void scan(e.code) });
  const chips: Chip[] = [
    ...(q.trim() ? [{ id: 'q', label: `Search: ${q.trim()}`, onRemove: () => touch(() => setQ('')) }] : []),
    ...(state !== 'all' ? [{ id: 'state', label: `Stock: ${STOCK_LABEL[state]}`, onRemove: () => touch(() => setState('all')) }] : []),
    ...(cat ? [{ id: 'cat', label: `Category: ${cat === '__none' ? 'Uncategorised' : catName.get(cat) ?? 'Unknown'}`, onRemove: () => touch(() => setCat('')) }] : []),
  ];
  const apply = (name: string, v: ViewFilters) => { setViewName(name); setQ(String(v.q ?? '')); setState((v.state as StockFilter) ?? 'all'); setCat(String(v.cat ?? '')); };
  const exportCsv = () => exportTable({
    filename: `stock-${new Date().toISOString().slice(0, 10)}.csv`, title: 'Stock on hand', period: chips.length ? chips.map((c) => String(c.label)).join(' · ') : 'All tracked items',
    header: ['Item', 'SKU', 'Barcode', 'Category', 'On hand', 'Reorder level', 'Status', ...(showCost ? [`Average cost (${currency})`, `Stock value at cost (${currency})`] : [])],
    rows: list.map((r) => [r.name, r.sku, r.barcode ?? '', catName.get(r.categoryId ?? '') ?? 'Uncategorised', r.measurementMode === 'weighted' ? r.onHand / (r.quantityScale ?? 1000) : r.onHand, r.threshold, STOCK_LABEL[stockState(r)], ...(showCost ? [majorAmount(r.avgCostMinor ?? 0, currency, locale), majorAmount(r.totalCostMinor ?? 0, currency, locale)] : [])]),
  });
  return (
    <Panel flush>
      <FilterBar searchLabel="Search" placeholder="Name, SKU or barcode" search={q} onSearch={(v) => touch(() => setQ(v))} chips={chips} onClear={() => touch(() => { setQ(''); setState('all'); setCat(''); })}
        actions={<><SavedViews scope="inventory" current={{ q, state, cat }} active={viewName} hasFilters={chips.length > 0} onApply={apply} /><Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!list.length} onClick={exportCsv}>Export CSV</Button></>}
        filters={<>
          <Field label="Stock level" hint={counts.out + counts.low ? `${counts.out} out · ${counts.low} running low` : 'Nothing is running low.'}>
            <Segmented label="Stock level" value={state} onChange={(v) => touch(() => setState(v))} options={[{ id: 'all', label: 'All' }, { id: 'out', label: 'Out' }, { id: 'low', label: 'Low' }, { id: 'in', label: 'In stock' }]} />
          </Field>
          <Field label="Category"><Select value={cat} onChange={(e) => touch(() => setCat(e.target.value))}><option value="">All categories</option><option value="__none">Uncategorised</option>{(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        </>} />
      <QueryBoundary query={query} rows={6}>{() => (
        <DataGrid caption="Stock on hand" rows={list} rowKey={(r) => r.variantId} emptyTitle={chips.length ? 'No items match these filters' : 'No stock-tracked products'} emptyBody={chips.length ? 'Remove a filter above to see more items.' : 'Turn on “Track stock” for a product to manage its inventory here.'}
          footer={<span>{list.length} item{list.length === 1 ? '' : 's'}{showCost ? ` · ${fmt(list.reduce((a, r) => a + (r.totalCostMinor ?? 0), 0))} at cost` : ''}</span>}
          columns={[
            { key: 'n', header: 'Item', sortValue: (r) => r.name, render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}{r.categoryId ? ` · ${catName.get(r.categoryId) ?? ''}` : ''}</span></> },
            { key: 'o', header: 'On hand', align: 'right', sortValue: (r) => r.onHand, render: (r) => r.measurementMode==='weighted'?`${r.onHand/(r.quantityScale??1000)} ${r.unit}`:r.onHand },
            { key: 't', header: 'Reorder at', align: 'right', help: 'The level at which this item counts as low stock.', sortValue: (r) => r.threshold, render: (r) => r.threshold },
            { key: 's', header: 'Status', sortValue: (r) => stockState(r), render: (r) => { const st = stockState(r); return <StatusBadge tone={st === 'out' ? 'danger' : st === 'low' ? 'warn' : 'success'}>{STOCK_LABEL[st]}</StatusBadge>; } },
            { key: 'a', header: 'Actions', align: 'right', render: (r) => can('inventory:write') ? <Button size="sm" variant="secondary" icon={<SlidersHorizontal size={16} aria-hidden />} onClick={() => setAdjust(r)}>Adjust</Button> : <span className="muted">View only</span> },
          ]} />
      )}</QueryBoundary>
      <AdjustDialog row={adjust} storeId={storeId} onClose={() => setAdjust(null)} />
    </Panel>
  );
}

function MovementsTab({ storeId }: { storeId: string }) {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const { rows } = useRows(storeId);
  const [variantId, setVariantId] = useState<string | null>(null);
  const showCosts = can('reports:read') || can('catalog:price');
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
            ...(showCosts ? [
              { key: 'uc', header: 'Unit cost', align: 'right' as const, render: (m: InventoryMovement) => m.unitCostMinor !== undefined ? fmt(m.unitCostMinor) : '—' },
              { key: 'cd', header: 'Value Δ', align: 'right' as const, render: (m: InventoryMovement) => {
                const cd = m.costDeltaMinor ?? 0;
                return <span className="mono" style={{ color: cd < 0 ? 'var(--danger)' : cd > 0 ? 'var(--success)' : undefined }}>{cd > 0 ? '+' : ''}{fmt(cd)}</span>;
              } },
            ] : []),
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
  const transfers = useQuery({ queryKey: ['transfers'], queryFn: () => api.listTransfers() });
  const [to, setTo] = useState('');
  const [variantId, setVariantId] = useState<string | null>(null);
  const [qty, setQty] = useState('1');
  const [lines, setLines] = useState<{ variantId: string; quantity: number }[]>([]);
  const [key, setKey] = useState(newId);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiving, setReceiving] = useState<string | null>(null);
  const others = (me?.stores ?? []).filter((s) => s.id !== storeId);
  const storeName = (id: string) => me?.stores.find((s) => s.id === id)?.name ?? 'Store';
  const itemName = (id: string) => rows.find((r) => r.variantId === id)?.name ?? 'Item';
  const writable = can('inventory:write');
  const n = Math.floor(Number(qty));
  const row = rows.find((r) => r.variantId === variantId);
  const tooMany = !!row && n > row.onHand;
  const alreadyAdded = !!variantId && lines.some((l) => l.variantId === variantId);
  const canAddLine = !!variantId && n > 0 && !tooMany && !alreadyAdded;
  const effectiveLines = lines.length > 0 ? lines : (variantId && n > 0 && !tooMany ? [{ variantId, quantity: n }] : []);

  const addLine = () => {
    if (!canAddLine) return;
    setLines((cur) => [...cur, { variantId: variantId!, quantity: n }]);
    setVariantId(null);
    setQty('1');
  };

  const submit = async () => {
    if (!to || effectiveLines.length === 0) return;
    setBusy(true); setError(null);
    try {
      await api.createTransfer({ fromStoreId: storeId, toStoreId: to, lines: effectiveLines }, key);
      setLines([]); setVariantId(null); setQty('1'); setKey(newId());
      await Promise.all([qc.invalidateQueries({ queryKey: ['transfers'] }), qc.invalidateQueries({ queryKey: ['inventory-full'] })]);
      toast.show('Transfer sent. Stock is in transit.');
    } catch (e) { setError(describeError(e)); if (!isOutcomeUnknown(e) && !(e instanceof StorefrontApiError && e.status === 0)) setKey(newId()); }
    finally { setBusy(false); }
  };
  const receive = async (t: Transfer) => {
    setReceiving(t.id);
    try { await api.receiveTransfer(t.id); await Promise.all([qc.invalidateQueries({ queryKey: ['transfers'] }), qc.invalidateQueries({ queryKey: ['inventory-full'] })]); toast.show('Transfer received into stock.'); }
    catch (e) { toast.show(describeError(e).message, 'danger'); await qc.invalidateQueries({ queryKey: ['transfers'] }); }
    finally { setReceiving(null); }
  };

  return (
    <div className="stack">
      {writable && others.length > 0 ? (
        <Panel title="New transfer" description={`Move one or more items from ${storeName(storeId)} to another store.`}>
          <div className="stack">
            {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
            <div className="sf-form-grid">
              <Field label="Send to"><Select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a store</option>{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
              <Field label="Quantity" error={tooMany ? `Only ${row!.onHand} on hand here.` : qty && !(n > 0) ? 'Enter a whole number above 0' : undefined}><Input inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
              <div className="sf-span row" style={{ alignItems: 'flex-end' }}>
                <div style={{ flex: 1 }}><Field label="Item"><Combobox label="Item to transfer" placeholder="Find an item" value={variantId} onChange={setVariantId} options={rows.map((r) => ({ value: r.variantId, label: r.name, hint: `${r.sku} · ${r.onHand} here` }))} /></Field></div>
                <Button variant="secondary" icon={<Plus size={16} aria-hidden />} disabled={!canAddLine} onClick={addLine}>Add item</Button>
              </div>
            </div>
            {lines.length > 0 ? (
              <ul className="list" aria-label="Transfer items">
                {lines.map((l) => (
                  <li key={l.variantId}>
                    <span>{itemName(l.variantId)}</span>
                    <span className="mono">{l.quantity} <Button size="sm" variant="ghost" aria-label={`Remove ${itemName(l.variantId)}`} icon={<Trash2 size={15} aria-hidden />} onClick={() => setLines((cur) => cur.filter((x) => x.variantId !== l.variantId))} /></span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div><Button icon={<ArrowRightLeft size={18} aria-hidden />} loading={busy} disabled={!to || effectiveLines.length === 0} onClick={submit}>Send transfer ({effectiveLines.length} item{effectiveLines.length === 1 ? '' : 's'})</Button></div>
          </div>
        </Panel>
      ) : writable ? <Banner tone="info" title="Add a second store to transfer stock.">Transfers move stock between stores in your business.</Banner> : <Banner tone="info">Your role can view transfers but not create or receive them.</Banner>}
      <Panel title="Transfers" description="Everything sent or received across your stores." flush>
        <QueryBoundary query={transfers} rows={4}>{(list) => (
          <DataGrid<Transfer> caption="Transfers" rows={list} rowKey={(t) => t.id} emptyTitle="No transfers yet" emptyBody="Sent transfers appear here until they are received."
            columns={[
              { key: 'w', header: 'Sent', sortValue: (t) => t.createdAt, render: (t) => formatDateTime(t.createdAt) },
              { key: 'r', header: 'Route', render: (t) => <>{storeName(t.fromStoreId)} → {storeName(t.toStoreId)}</> },
              { key: 'i', header: 'Item', render: (t) => t.lines.map((l) => `${l.quantity} × ${itemName(l.variantId)}`).join(', ') },
              { key: 's', header: 'Status', render: (t) => (t.status === 'received' ? <StatusBadge tone="success">Received{t.receivedAt ? ` ${formatDateTime(t.receivedAt)}` : ''}</StatusBadge> : <StatusBadge tone="warn">In transit</StatusBadge>) },
              { key: 'a', header: 'Actions', align: 'right', render: (t) => t.status === 'in_transit' && writable ? <Button size="sm" loading={receiving === t.id} onClick={() => void receive(t)}>Mark received</Button> : null },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

function RevalueDialog({ row, storeId, onClose }: { row: ValuationRow | null; storeId: string; onClose: () => void }) {
  const { api } = useSession();
  const { fmt, currency, locale } = useMoney();
  const digits = minorDigits(currency, locale);
  const qc = useQueryClient();
  const toast = useToast();
  const [unitCost, setUnitCost] = useState(row ? (row.avgCostMinor / 10 ** digits).toFixed(digits) : '');
  const [reason, setReason] = useState('Supplier cost revaluation');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  if (!row) return null;
  const nextMinor = parseMajor(unitCost, currency, locale);
  const valid = nextMinor !== null && reason.trim().length >= 3;
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      await api.revalueInventory({ storeId, variantId: row.variantId, newUnitCostMinor: nextMinor!, reason: reason.trim() });
      await Promise.all([qc.invalidateQueries({ queryKey: ['valuation'] }), qc.invalidateQueries({ queryKey: ['inventory-full'] }), qc.invalidateQueries({ queryKey: ['movements'] }), qc.invalidateQueries({ queryKey: ['report'] })]);
      toast.show(`Revalued ${row.productName} to ${fmt(nextMinor!)}/unit`);
      onClose();
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Revalue unit cost — ${row.productName}`} description={`${row.onHand} units on hand at current avg cost ${fmt(row.avgCostMinor)} (${fmt(row.totalCostMinor)} total asset value).`} dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={submit}>Apply revaluation</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label={`New unit cost (${currency})`} error={unitCost && nextMinor === null ? 'Invalid unit cost' : undefined}>
          <Input inputMode="decimal" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} data-autofocus />
        </Field>
        {nextMinor !== null ? (
          <p className="muted">New asset value: <strong className="mono">{fmt(nextMinor * row.onHand)}</strong> (Δ <span className="mono">{nextMinor * row.onHand - row.totalCostMinor >= 0 ? '+' : ''}{fmt(nextMinor * row.onHand - row.totalCostMinor)}</span>)</p>
        ) : null}
        <Field label="Audit reason" error={reason.trim().length > 0 && reason.trim().length < 3 ? 'At least 3 characters' : undefined}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function ValuationTab({ storeId }: { storeId: string }) {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const [search, setSearch] = useState('');
  const [revalueRow, setRevalueRow] = useState<ValuationRow | null>(null);
  const canRevalue = can('inventory:write') && can('catalog:price');
  const q = useQuery({ queryKey: ['valuation', storeId, search], queryFn: () => api.reportValuation({ storeId, search: search.trim() || undefined }) });
  const exportCsv = () => {
    if (!q.data) return;
    const csv = toCsv(
      ['Product', 'Variant', 'SKU', 'Category', 'On hand', 'Avg unit cost (minor)', 'Total asset value (minor)', 'Selling price (minor)', 'Retail value (minor)', 'Potential profit (minor)', 'Margin %'],
      q.data.rows.map((r) => [r.productName, r.variantName, r.sku ?? '', r.categoryName ?? 'Uncategorized', r.onHand, r.avgCostMinor, r.totalCostMinor, r.priceMinor, r.retailValueMinor, r.potentialProfitMinor, (r.marginBps / 100).toFixed(2)])
    );
    downloadCsv(`storefront-valuation-${storeId}.csv`, csv);
  };
  return (
    <div className="stack">
      <div className="grid-stats">
        <Stat icon={Package} label="Total asset value" value={q.data ? fmt(q.data.totalCostMinor) : '…'} note={q.data ? `${q.data.totalUnits} units in stock` : undefined} />
        <Stat icon={Receipt} label="Total retail value" value={q.data ? fmt(q.data.totalRetailMinor) : '…'} />
        <Stat icon={TrendingUp} label="Potential gross profit" value={q.data ? fmt(q.data.potentialProfitMinor) : '…'} note={q.data ? `${(q.data.marginBps / 100).toFixed(1)}% portfolio margin` : undefined} />
      </div>
      <Panel flush>
        <div className="toolbar">
          <SearchInput className="grow" icon={<Search size={18} aria-hidden />} aria-label="Search valuation" placeholder="Search product, variant or SKU" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!q.data} onClick={exportCsv}>Export CSV</Button>
        </div>
        <QueryBoundary query={q} rows={6}>{(v) => (
          <DataGrid<ValuationRow> caption="Inventory valuation" rows={v.rows} rowKey={(r) => `${r.storeId}:${r.variantId}`} initialSort={{ key: 'tc', dir: 'desc' }} emptyTitle="No valued inventory on hand" emptyBody="Receive a purchase order or add stock with a unit cost to track inventory valuation."
            columns={[
              { key: 'n', header: 'Item', sortValue: (r) => r.productName, render: (r) => <><span className="cell-strong">{r.variantName && r.variantName !== 'Default' ? `${r.productName} — ${r.variantName}` : r.productName}</span><span className="cell-sub">{r.sku ?? '—'}{r.categoryName ? ` · ${r.categoryName}` : ''}</span></> },
              { key: 'q', header: 'On hand', align: 'right', sortValue: (r) => r.onHand, render: (r) => r.onHand },
              { key: 'ac', header: 'Avg cost', align: 'right', sortValue: (r) => r.avgCostMinor, render: (r) => fmt(r.avgCostMinor) },
              { key: 'tc', header: 'Asset value', align: 'right', sortValue: (r) => r.totalCostMinor, render: (r) => <strong className="mono">{fmt(r.totalCostMinor)}</strong> },
              { key: 'rv', header: 'Retail value', align: 'right', sortValue: (r) => r.retailValueMinor, render: (r) => fmt(r.retailValueMinor) },
              { key: 'm', header: 'Margin', align: 'right', sortValue: (r) => r.marginBps, render: (r) => `${(r.marginBps / 100).toFixed(1)}%` },
              ...(canRevalue ? [{ key: 'act', header: 'Actions', align: 'right' as const, render: (r: ValuationRow) => <Button size="sm" variant="secondary" onClick={() => setRevalueRow(r)}>Revalue</Button> }] : []),
            ]} />
        )}</QueryBoundary>
      </Panel>
      {revalueRow ? <RevalueDialog key={`${revalueRow.storeId}:${revalueRow.variantId}`} row={revalueRow} storeId={storeId} onClose={() => setRevalueRow(null)} /> : null}
    </div>
  );
}

export function Inventory() {
  const { workspace, me, can } = useSession();
  const [tab, setTab] = useState('stock');
  useStockScanFallback(tab, setTab);
  const [trackingTab,setTrackingTab]=useState('serials');
  const storeId = workspace.storeId;
  const showValuation = can('reports:read') || can('catalog:price');
  const { rows } = useRows(storeId);
  if (!storeId) return <div className="page"><EmptyState title="Choose a store">Pick a store from the top bar to manage its inventory.</EmptyState></div>;
  return (
    <div className="page">
      <PageHead art="boxes" title="Inventory" subtitle={`Stock, replenishment, counts and product tracking for ${me?.stores.find((s) => s.id === storeId)?.name ?? 'this store'}.`} />
      <Tabs label="Inventory sections" value={tab} onChange={setTab} items={[
        { id: 'stock', label: 'Stock', panel: <StockTab storeId={storeId} /> },
        { id: 'reorder', label: 'Reorder', panel: <InventoryReorder storeId={storeId} /> },
        ...(showValuation ? [{ id: 'valuation', label: 'Valuation', panel: <ValuationTab storeId={storeId} /> }] : []),
        { id: 'history', label: 'History', panel: <MovementsTab storeId={storeId} /> },
        { id: 'stocktake', label: 'Counts', panel: <InventoryCounts storeId={storeId} items={rows.map(r=>({variantId:r.variantId,name:r.name,sku:r.sku,onHand:r.onHand}))} /> },
        { id: 'tracking', label: 'Product tracking', panel: <div className="stack"><Banner tone="info" title="Specialized inventory">Choose the tracking method that fits the item. Ordinary retail items need no additional setup. Serial, batch and weighted tracking are separate workflows; bundles consume stock from their components.</Banner><Tabs label="Product tracking methods" value={trackingTab} onChange={setTrackingTab} items={[
          { id: 'serials', label: 'Serials & IMEI', panel: <InventorySerials storeId={storeId} items={rows.map(r=>({variantId:r.variantId,name:r.name,sku:r.sku,onHand:r.onHand}))} /> },
          { id: 'batches', label: 'Batches & expiry', panel: <InventoryBatches storeId={storeId} items={rows.map(r=>({variantId:r.variantId,name:r.name,sku:r.sku,onHand:r.onHand}))} /> },
          { id: 'weighted', label: 'Weighted & scales', panel: <InventoryWeighted items={rows} /> },
          { id: 'bundles', label: 'Bundles', panel: <InventoryBundles storeId={storeId} /> },
        ]}/></div> },
        { id: 'transfers', label: 'Transfers', panel: <TransfersTab storeId={storeId} /> },
      ]} />
    </div>
  );
}

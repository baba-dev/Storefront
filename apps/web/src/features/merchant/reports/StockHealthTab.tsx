import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, PackageX, PackageMinus, Hourglass, PackageCheck } from 'lucide-react';
import { Button, DataGrid, Field, Panel, Segmented, Select, Stat, StatusBadge } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount } from '../../../lib/report-csv';
import type { StockHealthRow, StockHealthStatus } from '../../../api';
import { TabHead, type ReportCtx } from './shared';

const LABEL: Record<StockHealthStatus, string> = { out: 'Out of stock', low: 'Running low', dead: 'Not selling', healthy: 'Healthy' };
const TONE: Record<StockHealthStatus, 'danger' | 'warn' | 'neutral' | 'success'> = { out: 'danger', low: 'warn', dead: 'neutral', healthy: 'success' };
const HELP: Record<StockHealthStatus, string> = {
  out: 'Stock is zero or below, so these items cannot be sold. They are the first to reorder.',
  low: 'Stock is at or under the reorder level you set for the item. Reorder before they run out.',
  dead: 'Stock on hand but nothing sold in the look-back window. Cash is tied up in these. Consider a discount or a bundle.',
  healthy: 'Stock is above the reorder level and the item sold during the look-back window.',
};

export function StockHealthTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const [days, setDays] = useState('30');
  const [filter, setFilter] = useState<'all' | StockHealthStatus>('all');
  const [category, setCategory] = useState('');
  const query = useQuery({ queryKey: ['report', 'stock-health', ctx.storeId, days], queryFn: () => api.reportStockHealth({ storeId: ctx.storeId, days: Number(days) }) });
  const d = query.data;
  const categories = useMemo(() => [...new Set((d?.rows ?? []).map((r) => r.categoryName))].sort(), [d]);
  const rows = useMemo(() => (d?.rows ?? []).filter((r) => (filter === 'all' || r.status === filter) && (!category || r.categoryName === category)), [d, filter, category]);
  const exportCsv = () => exportTable({
    filename: `stock-health-${new Date().toISOString().slice(0, 10)}.csv`, title: 'Stock health', period: `${ctx.storeName} · sales looked at over the last ${days} days`,
    header: ['Status', 'Product', 'Variant', 'SKU', 'Category', 'Store', 'On hand', 'Reorder level', `Stock cost (${ctx.currency})`, `Price (${ctx.currency})`, `Units sold (${days} days)`, 'Days of cover'],
    rows: rows.map((r) => [LABEL[r.status], r.productName, r.variantName, r.sku, r.categoryName, r.storeName, r.onHand, r.threshold, majorAmount(r.costMinor, ctx.currency, ctx.locale), majorAmount(r.priceMinor, ctx.currency, ctx.locale), r.soldUnits, r.daysOfCover]),
  });
  const card = (s: StockHealthStatus, icon: typeof PackageX) => (
    <Stat icon={icon} label={LABEL[s]} help={HELP[s]} value={d ? String(d[s].items) : '…'} note={d ? (s === 'healthy' ? `${d[s].units} units` : `${d[s].units} units · ${fmt(d[s].costMinor)} at cost`) : undefined} />
  );
  return (
    <div className="tab-stack">
      <TabHead title="Stock health" help="A quick read on what needs attention. It looks at today's stock and at how much each item sold over the look-back window you choose." description="What to reorder, what is stuck on the shelf, and how much money each pile holds."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>} />
      <div className="grid-stats">{card('out', PackageX)}{card('low', PackageMinus)}{card('dead', Hourglass)}{card('healthy', PackageCheck)}</div>
      <Panel>
        <div className="sf-toolbar sf-toolbar-top">
          <Field label="Show"><Segmented label="Stock status" value={filter} onChange={setFilter} options={[{ id: 'all', label: 'All' }, { id: 'out', label: 'Out' }, { id: 'low', label: 'Low' }, { id: 'dead', label: 'Not selling' }]} /></Field>
          <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Sales look-back" hint="Used for “not selling” and days of cover."><Select value={days} onChange={(e) => setDays(e.target.value)}>{['14', '30', '60', '90'].map((x) => <option key={x} value={x}>Last {x} days</option>)}</Select></Field>
        </div>
      </Panel>
      <Panel flush>
        <QueryBoundary query={query} rows={5}>{() => (
          <DataGrid<StockHealthRow> caption="Items needing attention" rows={rows} rowKey={(r) => `${r.storeId}:${r.variantId}`} initialSort={{ key: 'k', dir: 'desc' }}
            emptyTitle="Nothing needs attention" emptyBody="Every tracked item is in stock and selling. Nice."
            footer={<span>{rows.length} item{rows.length === 1 ? '' : 's'} · {fmt(rows.reduce((a, r) => a + r.costMinor, 0))} of stock at cost{(d?.rows.length ?? 0) >= 300 ? ' · first 300 shown' : ''}</span>}
            columns={[
              { key: 's', header: 'Status', sortValue: (r) => r.status, render: (r) => <StatusBadge tone={TONE[r.status]}>{LABEL[r.status]}</StatusBadge> },
              { key: 'n', header: 'Item', sortValue: (r) => r.productName, render: (r) => <><span className="cell-strong">{r.productName}{r.variantName && r.variantName !== 'Default' ? ` · ${r.variantName}` : ''}</span><span className="cell-sub">{r.sku ?? 'No SKU'} · {r.categoryName}</span></> },
              { key: 'h', header: 'On hand', align: 'right', sortValue: (r) => r.onHand, render: (r) => <span className={r.onHand <= 0 ? 'variance-short' : undefined}>{r.onHand}</span> },
              { key: 't', header: 'Reorder at', align: 'right', help: 'The low-stock level set on the item.', sortValue: (r) => r.threshold, render: (r) => r.threshold },
              { key: 'q', header: 'Sold', align: 'right', help: `Units sold in the last ${days} days.`, sortValue: (r) => r.soldUnits, render: (r) => r.soldUnits },
              { key: 'c', header: 'Cover', align: 'right', help: 'How many days the current stock would last at the recent sales pace.', sortValue: (r) => r.daysOfCover ?? 9999, render: (r) => (r.daysOfCover === null ? <span className="muted">—</span> : `${r.daysOfCover} d`) },
              { key: 'k', header: 'Stock value', align: 'right', help: 'What the stock on hand cost you.', sortValue: (r) => r.costMinor, render: (r) => fmt(r.costMinor) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

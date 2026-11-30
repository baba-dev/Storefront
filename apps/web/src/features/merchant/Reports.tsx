import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Receipt, ShoppingBag, TrendingUp, Undo2 } from 'lucide-react';
import { Banner, Button, DataGrid, EmptyState, Field, Input, Panel, Select, Stat } from '@storefront/ui';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { addDays, isoDay } from '../../lib/format';
import { downloadCsv, toCsv } from '../../lib/csv';
import { tenderLabel } from '../../lib/receipt-text';
import type { ProductReportRow } from '../../api';

const PRESETS = [{ id: '1', label: 'Today', days: 0 }, { id: '7', label: 'Last 7 days', days: 6 }, { id: '30', label: 'Last 30 days', days: 29 }, { id: 'custom', label: 'Custom range', days: 0 }] as const;

export function Reports() {
  const { api, me, workspace, setStore } = useSession();
  const { fmt } = useMoney();
  const [preset, setPreset] = useState<string>('7');
  const [from, setFrom] = useState(isoDay(addDays(new Date(), -6)));
  const [to, setTo] = useState(isoDay(new Date()));
  const storeId = workspace.storeId;
  const choose = (id: string) => { setPreset(id); const p = PRESETS.find((x) => x.id === id); if (p && id !== 'custom') { setFrom(isoDay(addDays(new Date(), -p.days))); setTo(isoDay(new Date())); } };
  const valid = from <= to;
  const summary = useQuery({ queryKey: ['report', 'summary', storeId, from, to], enabled: !!storeId && valid, queryFn: () => api.reportSummary({ storeId: storeId!, from, to }) });
  const products = useQuery({ queryKey: ['report', 'products', storeId, from, to], enabled: !!storeId && valid, queryFn: () => api.reportProducts({ storeId: storeId!, from, to }) });
  const days = useMemo(() => summary.data?.byDay ?? [], [summary.data]);
  const max = Math.max(1, ...days.map((d) => d.amountMinor));
  const totalTender = Math.max(1, (summary.data?.byTender ?? []).reduce((a, t) => a + t.amountMinor, 0));
  if (!storeId) return <div className="page"><EmptyState title="Choose a store">Reports are per store. Pick one from the top bar.</EmptyState></div>;

  const exportCsv = () => {
    if (!summary.data) return;
    const s = summary.data;
    const csv = toCsv(['Section', 'Label', 'Value'], [
      ['Summary', 'Gross sales (minor units)', s.grossSalesMinor], ['Summary', 'Net sales (minor units)', s.netSalesMinor], ['Summary', 'Orders', s.orderCount], ['Summary', 'Refunds (minor units)', s.refundsMinor], ['Summary', 'Tax (minor units)', s.taxMinor],
      ...s.byTender.map((t) => ['Payment mix', tenderLabel[t.method], t.amountMinor] as (string | number)[]),
      ...s.byDay.map((d) => ['Daily sales', d.date, d.amountMinor] as (string | number)[]),
      ...(products.data ?? []).map((p) => ['Top products', `${p.name} (${p.sku})`, p.revenueMinor] as (string | number)[]),
    ]);
    downloadCsv(`storefront-report-${from}-to-${to}.csv`, csv);
  };

  return (
    <div className="page">
      <PageHead title="Reports" subtitle={`Sales performance for ${me?.stores.find((s) => s.id === storeId)?.name ?? 'this store'}.`} actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!summary.data} onClick={exportCsv}>Export CSV</Button>} />
      <Panel><div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Store"><Select value={storeId} onChange={(e) => setStore(e.target.value)}>{(me?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Period"><Select value={preset} onChange={(e) => choose(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
        <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => { setPreset('custom'); setFrom(e.target.value); }} /></Field>
        <Field label="To" error={!valid ? 'End date must be after start date' : undefined}><Input type="date" value={to} min={from} onChange={(e) => { setPreset('custom'); setTo(e.target.value); }} /></Field>
      </div></Panel>
      {summary.isError ? <ErrorPanel error={summary.error} onRetry={() => void summary.refetch()} /> : null}
      <div className="grid-stats">
        <Stat icon={TrendingUp} label="Gross sales" value={summary.data ? fmt(summary.data.grossSalesMinor) : '…'} note={summary.data ? `Net ${fmt(summary.data.netSalesMinor)}` : undefined} />
        <Stat icon={ShoppingBag} label="Orders" value={summary.data ? String(summary.data.orderCount) : '…'} />
        <Stat icon={Receipt} label="Average order" value={summary.data ? fmt(summary.data.averageOrderMinor) : '…'} note={summary.data ? `Tax ${fmt(summary.data.taxMinor)}` : undefined} />
        <Stat icon={Undo2} label="Refunds" value={summary.data ? fmt(summary.data.refundsMinor) : '…'} />
      </div>
      <div className="grid-2">
        <Panel title="Daily sales" description="Gross sales by day">
          {days.length === 0 ? <p className="muted">No sales in this period.</p> : (
            <>
              <div className="bars" role="img" aria-label={`Daily sales chart. ${days.map((d) => `${d.date}: ${fmt(d.amountMinor)}`).join('; ')}`}>{days.slice(-14).map((d) => <div key={d.date} className="bar"><div className="bar-fill" style={{ height: `${Math.max(2, (d.amountMinor / max) * 160)}px` }} /><span>{d.date.slice(5)}</span></div>)}</div>
            </>
          )}
        </Panel>
        <Panel title="Payment mix" description="How customers paid">
          <ul className="list">{(summary.data?.byTender ?? []).map((t) => <li key={t.method} style={{ display: 'block' }}><div className="row-between"><span>{tenderLabel[t.method]}</span><strong className="mono">{fmt(t.amountMinor)}</strong></div><div className="hbar" aria-hidden style={{ marginTop: 6 }}><span style={{ width: `${(t.amountMinor / totalTender) * 100}%` }} /></div><small>{t.count} payment{t.count === 1 ? '' : 's'}</small></li>)}</ul>
          {summary.data && summary.data.byTender.every((t) => t.amountMinor === 0) ? <p className="muted">No payments in this period.</p> : null}
        </Panel>
      </div>
      <Panel title="Top products" flush>
        <QueryBoundary query={products} rows={4}>{(rows) => (
          <DataGrid<ProductReportRow> caption="Top products" rows={rows} rowKey={(r) => r.variantId} initialSort={{ key: 'r', dir: 'desc' }} emptyTitle="No product sales" columns={[
            { key: 'n', header: 'Product', sortValue: (r) => r.name, render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></> },
            { key: 'q', header: 'Units', align: 'right', sortValue: (r) => r.quantity, render: (r) => r.quantity },
            { key: 'r', header: 'Revenue', align: 'right', sortValue: (r) => r.revenueMinor, render: (r) => fmt(r.revenueMinor) },
          ]} />
        )}</QueryBoundary>
      </Panel>
      <Banner tone="info" title="Staff performance isn't available yet.">API v1 exposes sales by store, tender and product only. Per-cashier reports need a reports endpoint from the backend track.</Banner>
    </div>
  );
}

import { CreditReport } from "./Wallet";
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Receipt, ShoppingBag, TrendingUp, Undo2 } from 'lucide-react';
import { Button, DataGrid, EmptyState, Field, Input, Panel, Select, Stat } from '@storefront/ui';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { addDays, isoDay } from '../../lib/format';
import { downloadCsv, toCsv } from '../../lib/csv';
import { tenderLabel } from '../../lib/receipt-text';
import type { CashierReportRow, ProductReportRow } from '../../api';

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
  const cashiers = useQuery({ queryKey: ['report', 'cashiers', storeId, from, to], enabled: !!storeId && valid, queryFn: () => api.reportCashiers({ storeId: storeId!, from, to }) });
  const days = useMemo(() => summary.data?.byDay ?? [], [summary.data]);
  const max = Math.max(1, ...days.map((d) => d.amountMinor));
  const totalTender = Math.max(1, (summary.data?.byTender ?? []).reduce((a, t) => a + t.amountMinor, 0));
  if (!storeId) return <div className="page"><EmptyState title="Choose a store">Reports are per store. Pick one from the top bar.</EmptyState></div>;

  const exportCsv = () => {
    if (!summary.data) return;
    const s = summary.data;
    const csv = toCsv(['Section', 'Label', 'Value'], [
      ['Summary', 'Gross sales (minor units)', s.grossSalesMinor],
      ['Summary', 'Net sales incl tax (minor units)', s.netSalesMinor],
      ['Summary', 'Net revenue excl tax (minor units)', s.netRevenueExclTaxMinor ?? (s.netSalesMinor - (s.netTaxMinor ?? s.taxMinor))],
      ['Summary', 'Orders', s.orderCount],
      ['Summary', 'Refunds (minor units)', s.refundsMinor],
      ['Summary', 'Net tax (minor units)', s.netTaxMinor ?? s.taxMinor],
      ['Summary', 'Gross COGS (minor units)', s.grossCogsMinor ?? s.cogsMinor ?? 0],
      ['Summary', 'Restocked COGS reversal (minor units)', s.restockedCogsMinor ?? 0],
      ['Summary', 'Net COGS (minor units)', s.netCogsMinor ?? s.cogsMinor ?? 0],
      ['Summary', 'Gross profit (minor units)', s.grossProfitMinor ?? s.grossMarginMinor ?? 0],
      ['Summary', 'Gross margin (%)', ((s.grossMarginBps ?? 0) / 100).toFixed(2)],
      ['Summary', 'Shrinkage & write-offs (minor units)', s.shrinkageMinor ?? 0],
      ...s.byTender.map((t) => ['Payment mix', tenderLabel[t.method], t.amountMinor] as (string | number)[]),
      ...s.byDay.map((d) => ['Daily sales', d.date, d.amountMinor] as (string | number)[]),
      ...s.byDay.map((d) => ['Daily COGS', d.date, d.cogsMinor ?? 0] as (string | number)[]),
      ...(products.data ?? []).map((p) => ['Top products revenue', `${p.name} (${p.sku})`, p.revenueMinor] as (string | number)[]),
      ...(products.data ?? []).map((p) => ['Top products COGS', `${p.name} (${p.sku})`, p.cogsMinor ?? 0] as (string | number)[]),
      ...(products.data ?? []).map((p) => ['Top products gross profit', `${p.name} (${p.sku})`, p.grossProfitMinor ?? 0] as (string | number)[]),
      ...(cashiers.data ?? []).map((c) => ['Staff performance', `${c.cashierEmail} (${c.orderCount} orders)`, c.netSalesMinor] as (string | number)[]),
    ]);
    downloadCsv(`storefront-report-${from}-to-${to}.csv`, csv);
  };

  return (
    <div className="page">
      <PageHead title="Reports" subtitle={`Sales, COGS and margin performance for ${me?.stores.find((s) => s.id === storeId)?.name ?? 'this store'}.`} actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!summary.data} onClick={exportCsv}>Export CSV</Button>} />
      <Panel><div className="row" style={{ alignItems: 'flex-end' }}>
        <Field label="Store"><Select value={storeId} onChange={(e) => setStore(e.target.value)}>{(me?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Period"><Select value={preset} onChange={(e) => choose(e.target.value)}>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
        <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => { setPreset('custom'); setFrom(e.target.value); }} /></Field>
        <Field label="To" error={!valid ? 'End date must be after start date' : undefined}><Input type="date" value={to} min={from} onChange={(e) => { setPreset('custom'); setTo(e.target.value); }} /></Field>
      </div></Panel>
      {summary.isError ? <ErrorPanel error={summary.error} onRetry={() => void summary.refetch()} /> : null}
      <div className="grid-stats">
        <Stat icon={TrendingUp} label="Net revenue (excl. tax)" value={summary.data ? fmt(summary.data.netRevenueExclTaxMinor ?? summary.data.netSalesMinor) : '…'} note={summary.data ? `Gross ${fmt(summary.data.grossSalesMinor)} · ${summary.data.orderCount} orders` : undefined} />
        <Stat icon={ShoppingBag} label="Net COGS" value={summary.data ? fmt(summary.data.netCogsMinor ?? summary.data.cogsMinor ?? 0) : '…'} note={summary.data?.restockedCogsMinor ? `Restocked -${fmt(summary.data.restockedCogsMinor)}` : undefined} />
        <Stat icon={Receipt} label="Gross profit" value={summary.data ? fmt(summary.data.grossProfitMinor ?? summary.data.grossMarginMinor ?? summary.data.netSalesMinor) : '…'} note={summary.data ? `${((summary.data.grossMarginBps ?? 0) / 100).toFixed(1)}% ex-tax margin` : undefined} />
        <Stat icon={Undo2} label="Shrinkage & refunds" value={summary.data ? fmt(summary.data.shrinkageMinor ?? 0) : '…'} note={summary.data ? `Refunds ${fmt(summary.data.refundsMinor)} · Tax ${fmt(summary.data.netTaxMinor ?? summary.data.taxMinor)}` : undefined} />
      </div>
      <div className="grid-2">
        <Panel title="Daily sales & COGS" description="Gross sales vs cost of goods by day">
          {days.length === 0 ? <p className="muted">No sales in this period.</p> : (
            <div className="bars" role="img" aria-label={`Daily sales chart. ${days.map((d) => `${d.date}: ${fmt(d.amountMinor)}`).join('; ')}`}>
              {days.slice(-14).map((d) => <div key={d.date} className="bar"><span className="mono" style={{ fontSize: 10 }}>{d.cogsMinor ? `COGS ${fmt(d.cogsMinor)}` : ''}</span><div className="bar-fill" style={{ height: `${Math.max(2, (d.amountMinor / max) * 160)}px` }} /><span>{d.date.slice(5)}</span></div>)}
            </div>
          )}
        </Panel>
        <Panel title="Payment mix" description="How customers paid">
          <ul className="list">{(summary.data?.byTender ?? []).map((t) => <li key={t.method} style={{ display: 'block' }}><div className="row-between"><span>{tenderLabel[t.method]}</span><strong className="mono">{fmt(t.amountMinor)}</strong></div><div className="hbar" aria-hidden style={{ marginTop: 6 }}><span style={{ width: `${(t.amountMinor / totalTender) * 100}%` }} /></div><small>{t.count} payment{t.count === 1 ? '' : 's'}</small></li>)}</ul>
          {summary.data && summary.data.byTender.every((t) => t.amountMinor === 0) ? <p className="muted">No payments in this period.</p> : null}
        </Panel>
      </div>
      <CreditReport />
      <Panel title="Top products" flush>
        <QueryBoundary query={products} rows={4}>{(rows) => (
          <DataGrid<ProductReportRow> caption="Top products" rows={rows} rowKey={(r) => r.variantId} initialSort={{ key: 'r', dir: 'desc' }} emptyTitle="No product sales" columns={[
            { key: 'n', header: 'Product', sortValue: (r) => r.name, render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></> },
            { key: 'q', header: 'Units', align: 'right', sortValue: (r) => r.quantity, render: (r) => r.quantity },
            { key: 'r', header: 'Revenue', align: 'right', sortValue: (r) => r.revenueMinor, render: (r) => fmt(r.revenueMinor) },
            { key: 'c', header: 'COGS', align: 'right', sortValue: (r) => r.cogsMinor ?? 0, render: (r) => fmt(r.cogsMinor ?? 0) },
            { key: 'p', header: 'Gross profit', align: 'right', sortValue: (r) => r.grossProfitMinor ?? 0, render: (r) => <strong className="mono">{fmt(r.grossProfitMinor ?? 0)}</strong> },
            { key: 'm', header: 'Margin', align: 'right', sortValue: (r) => r.marginBps ?? 0, render: (r) => `${((r.marginBps ?? 0) / 100).toFixed(1)}%` },
          ]} />
        )}</QueryBoundary>
      </Panel>
      <Panel title="Staff performance" description="Sales, discounts and refunds by cashier" flush>
        <QueryBoundary query={cashiers} rows={3}>{(rows) => (
          <DataGrid<CashierReportRow> caption="Staff performance" rows={rows} rowKey={(r) => r.cashierId} initialSort={{ key: 'n', dir: 'desc' }} emptyTitle="No cashier activity" columns={[
            { key: 'c', header: 'Operator', sortValue: (r) => r.cashierEmail, render: (r) => <span className="cell-strong">{r.cashierEmail}</span> },
            { key: 'o', header: 'Orders', align: 'right', sortValue: (r) => r.orderCount, render: (r) => r.orderCount },
            { key: 'd', header: 'Discounts', align: 'right', sortValue: (r) => r.discountMinor, render: (r) => fmt(r.discountMinor) },
            { key: 'r', header: 'Refunded', align: 'right', sortValue: (r) => r.refundedMinor, render: (r) => fmt(r.refundedMinor) },
            { key: 'n', header: 'Net sales', align: 'right', sortValue: (r) => r.netSalesMinor, render: (r) => fmt(r.netSalesMinor) },
          ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

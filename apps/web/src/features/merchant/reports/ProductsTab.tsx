import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { Button, DataGrid, Field, Panel, SearchInput } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount, percent } from '../../../lib/report-csv';
import type { ProductReportRow } from '../../../api';
import { pct, periodText, TabHead, type ReportCtx } from './shared';

export function ProductsTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: ['report', 'products', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportProducts({ storeId: ctx.storeId, ...ctx.period }) });
  const rows = useMemo(() => (query.data ?? []).filter((r) => !q.trim() || `${r.name} ${r.sku}`.toLowerCase().includes(q.trim().toLowerCase())), [query.data, q]);
  const exportCsv = () => exportTable({
    filename: `products-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Product sales', period: periodText(ctx),
    header: ['Product', 'SKU', 'Units sold', `Revenue (${ctx.currency})`, `Cost of goods (${ctx.currency})`, `Gross profit (${ctx.currency})`, 'Margin (%)'],
    rows: rows.map((r) => [r.name, r.sku, r.quantity, majorAmount(r.revenueMinor, ctx.currency, ctx.locale), majorAmount(r.cogsMinor ?? 0, ctx.currency, ctx.locale), majorAmount(r.grossProfitMinor ?? 0, ctx.currency, ctx.locale), percent(r.marginBps)]),
  });
  const totals = rows.reduce((a, r) => ({ units: a.units + r.quantity, revenue: a.revenue + r.revenueMinor, profit: a.profit + (r.grossProfitMinor ?? 0) }), { units: 0, revenue: 0, profit: 0 });
  return (
    <div className="tab-stack">
      <TabHead title="Products" help="Your best sellers by revenue. Margin is profit as a share of revenue excluding tax; low-margin products that sell a lot are worth a second look." description="What sold, how much it earned, and what it kept after cost."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>} />
      <Panel>
        <div className="sf-toolbar"><Field label="Find a product" className="sf-toolbar-grow"><SearchInput icon={<Search size={18} aria-hidden />} placeholder="Name or SKU" value={q} onChange={(e) => setQ(e.target.value)} /></Field></div>
      </Panel>
      <Panel flush>
        <QueryBoundary query={query} rows={6}>{() => (
          <DataGrid<ProductReportRow> caption="Product sales" rows={rows} rowKey={(r) => r.variantId} initialSort={{ key: 'r', dir: 'desc' }} emptyTitle={q ? 'No products match' : 'No product sales'} emptyBody={q ? 'Try a different name or SKU.' : 'Products appear here once they sell in this period.'}
            footer={<><span>{rows.length} product{rows.length === 1 ? '' : 's'} · {totals.units} units · {fmt(totals.revenue)} revenue</span><span>Gross profit {fmt(totals.profit)} · top 100 shown</span></>}
            columns={[
              { key: 'n', header: 'Product', sortValue: (r) => r.name, render: (r) => <><span className="cell-strong">{r.name}</span><span className="cell-sub">{r.sku}</span></> },
              { key: 'q', header: 'Units', align: 'right', sortValue: (r) => r.quantity, render: (r) => r.quantity },
              { key: 'r', header: 'Revenue', align: 'right', help: 'Sales of this product, before refunds.', sortValue: (r) => r.revenueMinor, render: (r) => fmt(r.revenueMinor) },
              { key: 'c', header: 'Cost', align: 'right', help: 'What the units sold cost you.', sortValue: (r) => r.cogsMinor ?? 0, render: (r) => fmt(r.cogsMinor ?? 0) },
              { key: 'p', header: 'Profit', align: 'right', sortValue: (r) => r.grossProfitMinor ?? 0, render: (r) => <strong className="mono">{fmt(r.grossProfitMinor ?? 0)}</strong> },
              { key: 'm', header: 'Margin', align: 'right', help: 'Profit divided by revenue excluding tax.', sortValue: (r) => r.marginBps ?? 0, render: (r) => pct(r.marginBps) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

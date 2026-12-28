import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button, DataGrid, Panel } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount, percent } from '../../../lib/report-csv';
import type { CategoryReportRow } from '../../../api';
import { pct, periodText, TabHead, type ReportCtx } from './shared';

export function CategoriesTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const query = useQuery({ queryKey: ['report', 'categories', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportCategories({ storeId: ctx.storeId, ...ctx.period }) });
  const exportCsv = () => query.data && exportTable({
    filename: `categories-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Sales by category', period: periodText(ctx),
    header: ['Category', 'Products sold', 'Units', 'Orders', `Gross sales (${ctx.currency})`, `Refunded (${ctx.currency})`, `Net revenue excl. tax (${ctx.currency})`, 'Share of revenue (%)', `Cost of goods (${ctx.currency})`, `Gross profit (${ctx.currency})`, 'Margin (%)'],
    rows: query.data.map((r) => [r.categoryName, r.productCount, r.units, r.orderCount, majorAmount(r.grossSalesMinor, ctx.currency, ctx.locale), majorAmount(r.refundedMinor, ctx.currency, ctx.locale), majorAmount(r.netRevenueExclTaxMinor, ctx.currency, ctx.locale), percent(r.shareBps), majorAmount(r.cogsMinor, ctx.currency, ctx.locale), majorAmount(r.grossProfitMinor, ctx.currency, ctx.locale), percent(r.marginBps)]),
  });
  return (
    <div className="tab-stack">
      <TabHead title="Categories" help="Revenue here excludes tax and has refunds taken off. A category's share is its part of all revenue in the period." description="Which parts of the shop earn the most, and which keep the most profit."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!query.data?.length} onClick={exportCsv}>Export CSV</Button>} />
      <Panel flush>
        <QueryBoundary query={query} rows={5}>{(rows) => (
          <DataGrid<CategoryReportRow> caption="Sales by category" rows={rows} rowKey={(r) => r.categoryId ?? 'none'} initialSort={{ key: 'n', dir: 'desc' }} emptyTitle="No category sales" emptyBody="Categories appear here once products sell in this period."
            columns={[
              { key: 'c', header: 'Category', sortValue: (r) => r.categoryName, render: (r) => <><span className="cell-strong">{r.categoryName}</span><span className="cell-sub">{r.productCount} product{r.productCount === 1 ? '' : 's'} · {r.orderCount} order{r.orderCount === 1 ? '' : 's'}</span></> },
              { key: 'u', header: 'Units', align: 'right', sortValue: (r) => r.units, render: (r) => r.units },
              { key: 'n', header: 'Net revenue', align: 'right', help: 'Sales excluding tax, after refunds.', sortValue: (r) => r.netRevenueExclTaxMinor, render: (r) => fmt(r.netRevenueExclTaxMinor) },
              { key: 's', header: 'Share', sortValue: (r) => r.shareBps, render: (r) => <div className="share-cell"><div className="hbar" aria-hidden><span style={{ width: `${r.shareBps / 100}%` }} /></div><span>{pct(r.shareBps)}</span></div> },
              { key: 'k', header: 'Cost', align: 'right', sortValue: (r) => r.cogsMinor, render: (r) => fmt(r.cogsMinor) },
              { key: 'p', header: 'Profit', align: 'right', sortValue: (r) => r.grossProfitMinor, render: (r) => <strong className="mono">{fmt(r.grossProfitMinor)}</strong> },
              { key: 'm', header: 'Margin', align: 'right', help: 'Profit divided by net revenue.', sortValue: (r) => r.marginBps, render: (r) => pct(r.marginBps) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button, DataGrid, Panel } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount } from '../../../lib/report-csv';
import { tenderLabel } from '../../../lib/receipt-text';
import { eachDay, periodText, TabHead, type ReportCtx } from './shared';

type Day = { date: string; orderCount: number; amountMinor: number; cogsMinor: number; averageMinor: number };

export function SalesTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const q = useQuery({ queryKey: ['report', 'summary', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportSummary({ storeId: ctx.storeId, ...ctx.period }) });
  const rows = (s: NonNullable<typeof q.data>): Day[] => {
    const byDay = new Map(s.byDay.map((d) => [d.date, d]));
    return eachDay(ctx.period).map((date) => {
      const d = byDay.get(date), orderCount = d?.orderCount ?? 0, amountMinor = d?.amountMinor ?? 0;
      return { date, orderCount, amountMinor, cogsMinor: d?.cogsMinor ?? 0, averageMinor: orderCount ? Math.round(amountMinor / orderCount) : 0 };
    }).reverse();
  };
  const exportCsv = () => {
    if (!q.data) return;
    const data = rows(q.data).reverse();
    exportTable({
      filename: `sales-by-day-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Sales by day', period: periodText(ctx),
      header: ['Date', 'Orders', `Gross sales (${ctx.currency})`, `Cost of goods (${ctx.currency})`, `Average order (${ctx.currency})`],
      rows: data.map((r) => [r.date, r.orderCount, majorAmount(r.amountMinor, ctx.currency, ctx.locale), majorAmount(r.cogsMinor, ctx.currency, ctx.locale), majorAmount(r.averageMinor, ctx.currency, ctx.locale)]),
      footer: ['Total', q.data.orderCount, majorAmount(q.data.grossSalesMinor, ctx.currency, ctx.locale), majorAmount(q.data.grossCogsMinor ?? 0, ctx.currency, ctx.locale), majorAmount(q.data.averageOrderMinor, ctx.currency, ctx.locale)],
    });
  };
  return (
    <div className="tab-stack">
      <TabHead title="Sales by day" help="Every day in the period is listed, including days with no sales, so gaps are easy to spot. Amounts include tax and are before refunds." description="Orders, takings and cost of goods for each day."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!q.data} onClick={exportCsv}>Export CSV</Button>} />
      <Panel flush>
        <QueryBoundary query={q} rows={6}>{(s) => (
          <DataGrid<Day> caption="Sales by day" rows={rows(s)} rowKey={(r) => r.date} initialSort={{ key: 'd', dir: 'desc' }} emptyTitle="No days in this period"
            footer={<><span>{s.orderCount} orders · {fmt(s.grossSalesMinor)} gross sales · average order {fmt(s.averageOrderMinor)}</span><span>Cost of goods {fmt(s.grossCogsMinor ?? 0)}</span></>}
            columns={[
              { key: 'd', header: 'Date', sortValue: (r) => r.date, render: (r) => <span className="cell-strong">{new Date(`${r.date}T12:00:00`).toLocaleDateString(ctx.locale, { weekday: 'short', day: 'numeric', month: 'short' })}</span> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (r) => r.orderCount, render: (r) => r.orderCount || <span className="muted">—</span> },
              { key: 'g', header: 'Gross sales', align: 'right', help: 'Takings including tax, before refunds.', sortValue: (r) => r.amountMinor, render: (r) => r.amountMinor ? fmt(r.amountMinor) : <span className="muted">—</span> },
              { key: 'c', header: 'Cost of goods', align: 'right', help: 'What the items sold that day cost you.', sortValue: (r) => r.cogsMinor, render: (r) => r.cogsMinor ? fmt(r.cogsMinor) : <span className="muted">—</span> },
              { key: 'a', header: 'Average order', align: 'right', sortValue: (r) => r.averageMinor, render: (r) => r.averageMinor ? fmt(r.averageMinor) : <span className="muted">—</span> },
            ]} />
        )}</QueryBoundary>
      </Panel>
      <Panel title="Payment methods" description="Totals for the whole period" help="Recorded by the cashier at the till.">
        <ul className="list">
          {(q.data?.byTender ?? []).map((t) => <li key={t.method}><span>{tenderLabel[t.method]}</span><span className="row"><small>{t.count} payment{t.count === 1 ? '' : 's'}</small><strong className="mono">{fmt(t.amountMinor)}</strong></span></li>)}
        </ul>
      </Panel>
    </div>
  );
}

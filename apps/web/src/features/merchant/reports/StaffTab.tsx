import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button, DataGrid, Panel } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount, percent } from '../../../lib/report-csv';
import type { CashierReportRow } from '../../../api';
import { periodText, TabHead, type ReportCtx } from './shared';

/** Discounts as a share of gross sales, in basis points, so people with very different volumes can be compared fairly. */
const discountRate = (r: CashierReportRow) => (r.grossSalesMinor > 0 ? Math.round((r.discountMinor * 10000) / (r.grossSalesMinor + r.discountMinor)) : 0);

export function StaffTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const query = useQuery({ queryKey: ['report', 'cashiers', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportCashiers({ storeId: ctx.storeId, ...ctx.period }) });
  const exportCsv = () => query.data && exportTable({
    filename: `staff-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Sales by staff member', period: periodText(ctx),
    header: ['Staff member', 'Orders', `Gross sales (${ctx.currency})`, `Average order (${ctx.currency})`, `Discounts (${ctx.currency})`, 'Discount rate (%)', `Refunds (${ctx.currency})`, `Net sales (${ctx.currency})`],
    rows: query.data.map((r) => [r.cashierEmail, r.orderCount, majorAmount(r.grossSalesMinor, ctx.currency, ctx.locale), majorAmount(r.orderCount ? Math.round(r.grossSalesMinor / r.orderCount) : 0, ctx.currency, ctx.locale), majorAmount(r.discountMinor, ctx.currency, ctx.locale), percent(discountRate(r)), majorAmount(r.refundedMinor, ctx.currency, ctx.locale), majorAmount(r.netSalesMinor, ctx.currency, ctx.locale)]),
  });
  return (
    <div className="tab-stack">
      <TabHead title="Staff" help="Discounts and refunds by cashier help you spot unusual patterns. A high number is not proof of a problem, but it is a good reason to have a conversation." description="Sales, discounts and refunds for each person who rang up sales."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!query.data?.length} onClick={exportCsv}>Export CSV</Button>} />
      <Panel flush>
        <QueryBoundary query={query} rows={4}>{(rows) => (
          <DataGrid<CashierReportRow> caption="Sales by staff" rows={rows} rowKey={(r) => r.cashierId} initialSort={{ key: 's', dir: 'desc' }} emptyTitle="No sales by staff in this period"
            columns={[
              { key: 'n', header: 'Staff member', sortValue: (r) => r.cashierEmail, render: (r) => <span className="cell-strong">{r.cashierEmail}</span> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (r) => r.orderCount, render: (r) => r.orderCount },
              { key: 's', header: 'Net sales', align: 'right', help: 'Gross sales minus refunds this person processed.', sortValue: (r) => r.netSalesMinor, render: (r) => <><strong className="mono">{fmt(r.netSalesMinor)}</strong><span className="cell-sub">Gross {fmt(r.grossSalesMinor)}</span></> },
              { key: 'a', header: 'Average order', align: 'right', sortValue: (r) => (r.orderCount ? r.grossSalesMinor / r.orderCount : 0), render: (r) => fmt(r.orderCount ? Math.round(r.grossSalesMinor / r.orderCount) : 0) },
              { key: 'd', header: 'Discounts', align: 'right', help: 'Discount value this person applied at the till, with its share of what they would otherwise have sold.', sortValue: (r) => r.discountMinor, render: (r) => (r.discountMinor ? <>{fmt(r.discountMinor)}<span className="cell-sub">{percent(discountRate(r))}% of sales</span></> : <span className="muted">—</span>) },
              { key: 'r', header: 'Refunds', align: 'right', sortValue: (r) => r.refundedMinor, render: (r) => (r.refundedMinor ? fmt(r.refundedMinor) : <span className="muted">—</span>) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

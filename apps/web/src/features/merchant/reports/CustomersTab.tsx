import { useQuery } from '@tanstack/react-query';
import { Download, UserPlus, Users, UserRound } from 'lucide-react';
import { Button, DataGrid, Panel, Stat, StatusBadge } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount } from '../../../lib/report-csv';
import { formatDate } from '../../../lib/format';
import type { CustomerReportRow } from '../../../api';
import { periodText, TabHead, type ReportCtx } from './shared';

export function CustomersTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const query = useQuery({ queryKey: ['report', 'customers', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportCustomers({ storeId: ctx.storeId, ...ctx.period }) });
  const d = query.data;
  const exportCsv = () => d && exportTable({
    filename: `customers-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Top customers', period: periodText(ctx),
    header: ['Customer', 'Email', 'Phone', 'Orders', `Spent (${ctx.currency})`, `Refunded (${ctx.currency})`, `Net (${ctx.currency})`, `Average order (${ctx.currency})`, 'First order', 'Last order', 'New this period'],
    rows: d.rows.map((r) => [r.name, r.email, r.phone, r.orderCount, majorAmount(r.grossSalesMinor, ctx.currency, ctx.locale), majorAmount(r.refundedMinor, ctx.currency, ctx.locale), majorAmount(r.netSalesMinor, ctx.currency, ctx.locale), majorAmount(r.averageOrderMinor, ctx.currency, ctx.locale), r.firstOrderAt.slice(0, 10), r.lastOrderAt.slice(0, 10), r.isNew ? 'Yes' : 'No']),
  });
  const walkShare = d && d.walkIn.orderCount + d.rows.reduce((a, r) => a + r.orderCount, 0) > 0 ? Math.round((d.walkIn.orderCount / (d.walkIn.orderCount + d.rows.reduce((a, r) => a + r.orderCount, 0))) * 100) : 0;
  return (
    <div className="tab-stack">
      <TabHead title="Customers" help="Only sales linked to a customer record are listed. Walk-in sales have no customer attached, so they are counted separately." description="Who buys from you, how often, and how much."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!d?.rows.length} onClick={exportCsv}>Export CSV</Button>} />
      <div className="grid-3">
        <Stat icon={Users} label="Customers who bought" help="Distinct customers with at least one sale in this period." value={d ? String(d.identifiedCustomers) : '…'} />
        <Stat icon={UserPlus} label="New customers" help="Customers whose very first purchase happened in this period." value={d ? String(d.newCustomers) : '…'} note={d && d.identifiedCustomers ? `${Math.round((d.newCustomers / d.identifiedCustomers) * 100)}% of buyers` : undefined} />
        <Stat icon={UserRound} label="Walk-in sales" help="Sales with no customer attached. Adding a customer at the till turns these into repeat-buyer data." value={d ? String(d.walkIn.orderCount) : '…'} note={d ? `${fmt(d.walkIn.grossSalesMinor)} · ${walkShare}% of orders` : undefined} />
      </div>
      <Panel title="Top customers" description="Ranked by spend in this period" flush>
        <QueryBoundary query={query} rows={5}>{(r) => (
          <DataGrid<CustomerReportRow> caption="Top customers" rows={r.rows} rowKey={(x) => x.customerId} initialSort={{ key: 's', dir: 'desc' }} emptyTitle="No customer sales in this period" emptyBody="Attach a customer to a sale at the register and they will appear here."
            columns={[
              { key: 'n', header: 'Customer', sortValue: (x) => x.name, render: (x) => <><span className="cell-strong">{x.name}{x.isNew ? <>{' '}<StatusBadge tone="info">New</StatusBadge></> : null}</span><span className="cell-sub">{x.email ?? x.phone ?? 'No contact details'}</span></> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (x) => x.orderCount, render: (x) => x.orderCount },
              { key: 's', header: 'Spent', align: 'right', help: 'Gross sales to this customer, before refunds.', sortValue: (x) => x.grossSalesMinor, render: (x) => <strong className="mono">{fmt(x.grossSalesMinor)}</strong> },
              { key: 'r', header: 'Refunded', align: 'right', sortValue: (x) => x.refundedMinor, render: (x) => (x.refundedMinor ? fmt(x.refundedMinor) : <span className="muted">—</span>) },
              { key: 'a', header: 'Average order', align: 'right', sortValue: (x) => x.averageOrderMinor, render: (x) => fmt(x.averageOrderMinor) },
              { key: 'l', header: 'Last order', sortValue: (x) => x.lastOrderAt, render: (x) => formatDate(x.lastOrderAt, ctx.locale) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

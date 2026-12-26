import { useQuery } from '@tanstack/react-query';
import { Download, Scale, TriangleAlert, CircleCheck, Lock } from 'lucide-react';
import { Banner, Button, DataGrid, Panel, Stat, StatusBadge } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount } from '../../../lib/report-csv';
import { formatDateTime } from '../../../lib/format';
import type { CashUpRow } from '../../../api';
import { periodText, TabHead, type ReportCtx } from './shared';

export function CashUpTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const query = useQuery({ queryKey: ['report', 'cashup', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportCashUp({ storeId: ctx.storeId, ...ctx.period }) });
  const d = query.data;
  const tone = (v: number | null) => (v === null ? '' : v === 0 ? 'variance-ok' : v < 0 ? 'variance-short' : 'variance-over');
  const exportCsv = () => d && exportTable({
    filename: `cash-up-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Register cash-up', period: periodText(ctx),
    header: ['Register', 'Store', 'Opened', 'Closed', 'Opened by', 'Closed by', `Opening cash (${ctx.currency})`, `Expected cash (${ctx.currency})`, `Counted cash (${ctx.currency})`, `Variance (${ctx.currency})`, 'Orders', `Sales (${ctx.currency})`, 'Notes'],
    rows: d.sessions.map((s) => [s.registerName, s.storeName, s.openedAt, s.closedAt, s.openedByEmail, s.closedByEmail, majorAmount(s.openingCashMinor, ctx.currency, ctx.locale), majorAmount(s.expectedCashMinor, ctx.currency, ctx.locale), majorAmount(s.countedCashMinor, ctx.currency, ctx.locale), majorAmount(s.varianceMinor, ctx.currency, ctx.locale), s.orderCount, majorAmount(s.salesMinor, ctx.currency, ctx.locale), s.notes]),
  });
  return (
    <div className="tab-stack">
      <TabHead title="Register cash-up" help="At closing, staff count the cash in the drawer. The variance is what they counted minus what the system expected (opening cash plus cash sales, less cash refunds and payouts). A negative number means the drawer is short." description="Every shift's drawer count, with shortages and overages called out."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!d?.sessions.length} onClick={exportCsv}>Export CSV</Button>} />
      <div className="grid-stats">
        <Stat icon={Lock} label="Shifts closed" help="Register sessions that were counted and closed in this period." value={d ? String(d.sessionCount) : '…'} note={d?.openCount ? `${d.openCount} still open` : undefined} />
        <Stat icon={CircleCheck} label="Counted exactly" help="Closed shifts where the count matched the expected cash to the last unit." value={d ? String(d.exactCount) : '…'} note={d && d.sessionCount ? `${Math.round((d.exactCount / d.sessionCount) * 100)}% of shifts` : undefined} />
        <Stat icon={TriangleAlert} label="Total short" help="Add up every shift where the drawer had less cash than expected." value={d ? fmt(Math.abs(d.shortMinor)) : '…'} />
        <Stat icon={Scale} label="Net variance" help="Overages minus shortages across all closed shifts. Close to zero is healthy." value={d ? fmt(d.netVarianceMinor) : '…'} note={d && d.overMinor ? `${fmt(d.overMinor)} over` : undefined} />
      </div>
      {d && d.openCount > 0 ? <Banner tone="warn" title="Some registers are still open">Open shifts have no count yet, so they are left out of the totals above.</Banner> : null}
      <Panel flush>
        <QueryBoundary query={query} rows={5}>{(r) => (
          <DataGrid<CashUpRow> caption="Register shifts" rows={r.sessions} rowKey={(x) => x.id} initialSort={{ key: 't', dir: 'desc' }} emptyTitle="No shifts in this period" emptyBody="Closed and open register sessions will appear here."
            columns={[
              { key: 'n', header: 'Register', sortValue: (x) => x.registerName, render: (x) => <><span className="cell-strong">{x.registerName}</span><span className="cell-sub">{x.storeName}{x.openedByEmail ? ` · ${x.openedByEmail}` : ''}</span></> },
              { key: 't', header: 'Shift', sortValue: (x) => x.closedAt ?? x.openedAt, render: (x) => {
                const day = (iso: string) => new Date(iso).toLocaleDateString(ctx.locale, { dateStyle: 'medium' });
                const time = (iso: string) => new Date(iso).toLocaleTimeString(ctx.locale, { timeStyle: 'short' });
                return <><span className="cell-strong">{day(x.openedAt)}</span><span className="cell-sub">{x.closedAt ? (day(x.closedAt) === day(x.openedAt) ? `${time(x.openedAt)} – ${time(x.closedAt)}` : `${formatDateTime(x.openedAt, ctx.locale)} – ${formatDateTime(x.closedAt, ctx.locale)}`) : <><StatusBadge tone="warn">Open</StatusBadge> since {time(x.openedAt)}</>}</span></>;
              } },
              { key: 'o', header: 'Opening', align: 'right', sortValue: (x) => x.openingCashMinor, render: (x) => fmt(x.openingCashMinor) },
              { key: 'e', header: 'Expected', align: 'right', help: 'Opening cash plus cash sales, minus refunds and payouts.', sortValue: (x) => x.expectedCashMinor ?? 0, render: (x) => (x.expectedCashMinor === null ? <span className="muted">—</span> : fmt(x.expectedCashMinor)) },
              { key: 'c', header: 'Counted', align: 'right', sortValue: (x) => x.countedCashMinor ?? 0, render: (x) => (x.countedCashMinor === null ? <span className="muted">—</span> : fmt(x.countedCashMinor)) },
              { key: 'v', header: 'Variance', align: 'right', help: 'Counted minus expected. Red means short, amber means over.', sortValue: (x) => x.varianceMinor ?? 0, render: (x) => (x.varianceMinor === null ? <span className="muted">—</span> : <span className={`mono ${tone(x.varianceMinor)}`}>{x.varianceMinor > 0 ? '+' : ''}{fmt(x.varianceMinor)}</span>) },
              { key: 's', header: 'Sales', align: 'right', sortValue: (x) => x.salesMinor, render: (x) => <><span>{fmt(x.salesMinor)}</span><span className="cell-sub">{x.orderCount} order{x.orderCount === 1 ? '' : 's'}</span></> },
              { key: 'x', header: 'Notes', render: (x) => (x.notes ? <span title={x.notes}>{x.notes.length > 40 ? `${x.notes.slice(0, 40)}…` : x.notes}</span> : <span className="muted">—</span>) },
            ]} />
        )}</QueryBoundary>
      </Panel>
    </div>
  );
}

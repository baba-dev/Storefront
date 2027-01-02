import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Banner, Button, DataGrid, Panel, Stat } from '@storefront/ui';
import { Landmark, Undo2, Percent } from 'lucide-react';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { exportTable, majorAmount, percent } from '../../../lib/report-csv';
import type { TaxReportRow } from '../../../api';
import { periodText, TabHead, type ReportCtx } from './shared';

export function TaxesTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const query = useQuery({ queryKey: ['report', 'taxes', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportTaxes({ storeId: ctx.storeId, ...ctx.period }) });
  const d = query.data;
  const exportCsv = () => d && exportTable({
    filename: `tax-${ctx.period.from}-to-${ctx.period.to}.csv`, title: 'Tax collected by rate', period: periodText(ctx),
    header: ['Rate (%)', 'Prices', 'Orders', `Taxable amount (${ctx.currency})`, `Tax collected (${ctx.currency})`, `Tax refunded (${ctx.currency})`, `Net tax (${ctx.currency})`, `Net taxable amount (${ctx.currency})`],
    rows: d.rows.map((r) => [percent(r.rateBps), r.taxMode === 'inclusive' ? 'Tax included' : 'Tax added', r.orderCount, majorAmount(r.taxableMinor, ctx.currency, ctx.locale), majorAmount(r.taxMinor, ctx.currency, ctx.locale), majorAmount(r.refundedTaxMinor, ctx.currency, ctx.locale), majorAmount(r.netTaxMinor, ctx.currency, ctx.locale), majorAmount(r.netTaxableMinor, ctx.currency, ctx.locale)]),
    footer: d ? ['Total', '', '', '', majorAmount(d.totalTaxMinor, ctx.currency, ctx.locale), majorAmount(d.totalRefundedTaxMinor, ctx.currency, ctx.locale), majorAmount(d.totalNetTaxMinor, ctx.currency, ctx.locale), ''] : undefined,
  });
  return (
    <div className="tab-stack">
      <TabHead title="Tax" help="Use this to prepare a tax filing. Figures are worked out from each sale as it was rung up, so later changes to a product's tax rate never rewrite history." description="Tax collected from customers, grouped by rate, with refunds taken off."
        actions={<Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!d?.rows.length} onClick={exportCsv}>Export CSV</Button>} />
      <div className="grid-3">
        <Stat icon={Landmark} label="Tax collected" help="Tax charged on sales in this period, before refunds." value={d ? fmt(d.totalTaxMinor) : '…'} />
        <Stat icon={Undo2} label="Tax refunded" help="Tax returned to customers through refunds in this period." value={d ? fmt(d.totalRefundedTaxMinor) : '…'} />
        <Stat icon={Percent} label="Net tax owed" help="Tax collected minus tax refunded. This is the amount to report." value={d ? fmt(d.totalNetTaxMinor) : '…'} />
      </div>
      <Panel flush>
        <QueryBoundary query={query} rows={4}>{(r) => (
          <DataGrid<TaxReportRow> caption="Tax by rate" rows={r.rows} rowKey={(x) => `${x.rateBps}:${x.taxMode}`} initialSort={{ key: 'r', dir: 'desc' }} emptyTitle="No sales in this period" emptyBody="Tax appears here once sales are recorded."
            columns={[
              { key: 'r', header: 'Rate', sortValue: (x) => x.rateBps, render: (x) => <><span className="cell-strong">{percent(x.rateBps)}%</span><span className="cell-sub">{x.taxMode === 'inclusive' ? 'Tax included in price' : 'Tax added to price'}</span></> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (x) => x.orderCount, render: (x) => x.orderCount },
              { key: 't', header: 'Taxable amount', align: 'right', help: 'The part of the sale the tax was charged on.', sortValue: (x) => x.netTaxableMinor, render: (x) => fmt(x.netTaxableMinor) },
              { key: 'c', header: 'Collected', align: 'right', sortValue: (x) => x.taxMinor, render: (x) => fmt(x.taxMinor) },
              { key: 'f', header: 'Refunded', align: 'right', sortValue: (x) => x.refundedTaxMinor, render: (x) => (x.refundedTaxMinor ? fmt(x.refundedTaxMinor) : <span className="muted">—</span>) },
              { key: 'n', header: 'Net tax', align: 'right', sortValue: (x) => x.netTaxMinor, render: (x) => <strong className="mono">{fmt(x.netTaxMinor)}</strong> },
            ]} />
        )}</QueryBoundary>
      </Panel>
      <Banner tone="info">Rates are worked out from the tax on each line, so a rate such as 18% may show as 17.9% or 18.1% where amounts were rounded. Check the figures with your accountant before filing.</Banner>
    </div>
  );
}

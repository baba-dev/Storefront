import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Coins, Percent, Receipt, ShoppingBag, TrendingUp, Undo2, Users, Wallet } from 'lucide-react';
import { Delta, Panel, Stat, Banner } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { useMoney } from '../../../components/useMoney';
import { TrendChart } from '../../../components/TrendChart';
import { ErrorPanel } from '../../../components/QueryBoundary';
import { tenderLabel } from '../../../lib/receipt-text';
import type { ReportSummary } from '../../../api';
import { eachDay, pct, prevText, shortDay, TabHead, useAxisFormat, type ReportCtx } from './shared';

const netRevenue = (s: ReportSummary) => s.netRevenueExclTaxMinor ?? s.netSalesMinor;
const profit = (s: ReportSummary) => s.grossProfitMinor ?? s.grossMarginMinor ?? 0;

export function OverviewTab({ ctx }: { ctx: ReportCtx }) {
  const { api } = useSession();
  const { fmt } = useMoney();
  const axis = useAxisFormat(ctx.currency, ctx.locale);
  const cur = useQuery({ queryKey: ['report', 'summary', ctx.storeId, ctx.period.from, ctx.period.to], queryFn: () => api.reportSummary({ storeId: ctx.storeId, ...ctx.period }) });
  const prev = useQuery({ queryKey: ['report', 'summary', ctx.storeId, ctx.prev?.from, ctx.prev?.to], enabled: ctx.compare && !!ctx.prev, queryFn: () => api.reportSummary({ storeId: ctx.storeId, ...ctx.prev! }) });
  const s = cur.data, p = ctx.compare ? prev.data : undefined;
  const label = ctx.compare && ctx.prev ? prevText(ctx) : 'previous period';

  const points = useMemo(() => {
    if (!s) return [];
    const days = eachDay(ctx.period), prevDays = ctx.prev ? eachDay(ctx.prev) : [];
    const now = new Map(s.byDay.map((d) => [d.date, d.amountMinor]));
    const before = new Map((p?.byDay ?? []).map((d) => [d.date, d.amountMinor]));
    return days.map((d, i) => ({ key: d, label: shortDay(d, ctx.locale), value: now.get(d) ?? 0, compare: p && prevDays[i] ? before.get(prevDays[i]!) ?? 0 : null }));
  }, [s, p, ctx.period, ctx.prev, ctx.locale]);

  const best = s?.byDay.reduce<ReportSummary['byDay'][number] | null>((m, d) => (!m || d.amountMinor > m.amountMinor ? d : m), null);
  const totalTender = Math.max(1, (s?.byTender ?? []).reduce((a, t) => a + t.amountMinor, 0));
  const dayCount = eachDay(ctx.period).length;
  const d = (a: number | undefined, b: number | undefined, invert?: boolean) => (s && p && a !== undefined && b !== undefined ? <Delta current={a} previous={b} invert={invert} label={label} /> : undefined);

  return (
    <div className="tab-stack">
      <TabHead title="Overview" description="The headline numbers for this period, and how they compare with the one before it."
        help="All money figures exclude tax unless the label says otherwise, and refunds are already taken off." />
      {cur.isError ? <ErrorPanel error={cur.error} onRetry={() => void cur.refetch()} /> : null}
      <div className="grid-stats">
        <Stat icon={TrendingUp} label="Net revenue" help="Sales after refunds, excluding tax. This is the money the business actually earned from selling." value={s ? fmt(netRevenue(s)) : '…'} delta={d(s && netRevenue(s), p && netRevenue(p))} note={s ? `Gross ${fmt(s.grossSalesMinor)}` : undefined} />
        <Stat icon={ShoppingBag} label="Orders" help="Completed sales in the period. Fully returned orders still count as orders; the refund is netted off revenue." value={s ? String(s.orderCount) : '…'} delta={d(s?.orderCount, p?.orderCount)} note={s && dayCount > 1 ? `${(s.orderCount / dayCount).toFixed(1)} per day` : undefined} />
        <Stat icon={Receipt} label="Average order" help="Gross sales divided by the number of orders." value={s ? fmt(s.averageOrderMinor) : '…'} delta={d(s?.averageOrderMinor, p?.averageOrderMinor)} />
        <Stat icon={Coins} label="Gross profit" help="Net revenue minus the cost of the goods sold. Returned items put back into stock give their cost back." value={s ? fmt(profit(s)) : '…'} delta={d(s && profit(s), p && profit(p))} note={s ? `${pct(s.grossMarginBps)} margin` : undefined} />
        <Stat icon={Percent} label="Margin" help="Gross profit as a share of net revenue. A higher number means more of each sale is kept." value={s ? pct(s.grossMarginBps) : '…'} delta={d(s?.grossMarginBps, p?.grossMarginBps)} />
        <Stat icon={Undo2} label="Refunds" help="Money handed back to customers in the period. Lower is better." value={s ? fmt(s.refundsMinor) : '…'} delta={d(s?.refundsMinor, p?.refundsMinor, true)} note={s?.refundCount ? `${s.refundCount} refund${s.refundCount === 1 ? '' : 's'}` : undefined} />
        <Stat icon={Wallet} label="Discounts given" help="Total discount applied at the till, by staff, member or promotion. Lower is better if you want to protect margin." value={s ? fmt(s.discountMinor ?? 0) : '…'} delta={d(s?.discountMinor ?? 0, p?.discountMinor ?? 0, true)} />
        <Stat icon={Users} label="Shrinkage" help="Cost of stock written off as damaged, lost or corrected in stocktakes. Lower is better." value={s ? fmt(s.shrinkageMinor ?? 0) : '…'} delta={d(s?.shrinkageMinor ?? 0, p?.shrinkageMinor ?? 0, true)} />
      </div>
      <div className="grid-2">
        <Panel title="Daily sales" description="Gross sales per day" help="Each bar is one day's sales including tax. The line shows the same day of the previous period, so you can see whether you are ahead or behind.">
          {!s ? <div className="sf-skeleton" style={{ height: 220 }} /> : points.every((x) => x.value === 0 && !x.compare) ? <p className="muted">No sales in this period yet.</p> : <TrendChart points={points} format={fmt} axis={axis} measure="Gross sales" height={300} compareLabel={ctx.prev ? `Previous period (${prevText(ctx)})` : 'Previous period'} />}
        </Panel>
        <div className="tab-stack">
          <Panel title="Payment mix" description="How customers paid" help="Card and UPI amounts are recorded by the cashier at the till, not confirmed by a payment gateway.">
            <ul className="list">
              {(s?.byTender ?? []).filter((t) => t.amountMinor > 0).map((t) => (
                <li key={t.method} style={{ display: 'block' }}>
                  <div className="row-between"><span>{tenderLabel[t.method]}</span><strong className="mono">{fmt(t.amountMinor)}</strong></div>
                  <div className="hbar" aria-hidden style={{ marginTop: 6 }}><span style={{ width: `${(t.amountMinor / totalTender) * 100}%` }} /></div>
                  <small>{t.count} payment{t.count === 1 ? '' : 's'} · {Math.round((t.amountMinor / totalTender) * 100)}%</small>
                </li>
              ))}
            </ul>
            {s && s.byTender.every((t) => t.amountMinor === 0) ? <p className="muted">No payments in this period.</p> : null}
          </Panel>
          <Panel title="Highlights">
            <ul className="insight-list">
              <li><span>Best day</span><strong>{best ? `${shortDay(best.date, ctx.locale)} · ${fmt(best.amountMinor)}` : '—'}</strong></li>
              <li><span>Average per day</span><strong>{s ? fmt(Math.round(s.grossSalesMinor / dayCount)) : '—'}</strong></li>
              <li><span>Tax collected (net)</span><strong>{s ? fmt(s.netTaxMinor ?? s.taxMinor) : '—'}</strong></li>
              <li><span>Cost of goods sold</span><strong>{s ? fmt(s.netCogsMinor ?? s.cogsMinor ?? 0) : '—'}</strong></li>
            </ul>
          </Panel>
        </div>
      </div>
      {ctx.compare && prev.isError ? <Banner tone="warn">The previous period could not be loaded, so changes are hidden.</Banner> : null}
    </div>
  );
}

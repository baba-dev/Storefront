import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Package, ScanBarcode, ShoppingBag, TrendingUp, Undo2 } from 'lucide-react';
import { Banner, DataGrid, Delta, EmptyState, Panel, Stat, StatusBadge } from '@storefront/ui';
import { Navigate } from 'react-router';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { addDays, formatDateTime, isoDay } from '../../lib/format';
import type { Order } from '../../api';
import { statusTone } from './Orders';
import { canAccess } from '../../state/permissions';
import { GettingStarted, type GettingStartedItem } from '../onboarding/GettingStarted';
import { settingsHref } from '../onboarding/progress';

export function Overview() {
  const { api, me, workspace, can, mode } = useSession();
  const { fmt } = useMoney();
  const storeId = workspace.storeId;
  const today = isoDay(new Date());
  const weekStart = isoDay(addDays(new Date(), -6));
  const summary = useQuery({ queryKey: ['report', 'summary', storeId, weekStart, today], enabled: !!storeId && can('reports:read'), queryFn: () => api.reportSummary({ storeId: storeId!, from: weekStart, to: today }) });
  const prevStart = isoDay(addDays(new Date(), -13)), prevEnd = isoDay(addDays(new Date(), -7));
  const prev = useQuery({ queryKey: ['report', 'summary', storeId, prevStart, prevEnd], enabled: !!storeId && can('reports:read'), queryFn: () => api.reportSummary({ storeId: storeId!, from: prevStart, to: prevEnd }) });
  const yesterday = isoDay(addDays(new Date(), -1));
  const yQ = useQuery({ queryKey: ['report', 'summary', storeId, yesterday, yesterday], enabled: !!storeId && can('reports:read'), queryFn: () => api.reportSummary({ storeId: storeId!, from: yesterday, to: yesterday }) });
  const health = useQuery({ queryKey: ['report', 'stock-health', storeId, 30], enabled: !!storeId && can('reports:read'), staleTime: 60_000, queryFn: () => api.reportStockHealth({ storeId: storeId!, days: 30 }) });
  const todayQ = useQuery({ queryKey: ['report', 'summary', storeId, today, today], enabled: !!storeId && can('reports:read'), queryFn: () => api.reportSummary({ storeId: storeId!, from: today, to: today }) });
  const orders = useQuery({ queryKey: ['orders', storeId, weekStart, today], enabled: !!storeId && can('sales:read'), queryFn: () => api.listOrders({ storeId: storeId!, from: weekStart, to: today }) });
  const products = useQuery({ queryKey: ['products', 'all'], enabled: can('catalog:read'), queryFn: () => api.listAllProducts() });
  const inventory = useQuery({ queryKey: ['inventory-full', storeId], enabled: !!storeId && can('inventory:read'), queryFn: () => api.listInventory(storeId!) });
  const valuation = useQuery({ queryKey: ['valuation', storeId], enabled: !!storeId && can('reports:read'), queryFn: () => api.reportValuation({ storeId: storeId! }) });

  if (me && !canAccess(me.role, 'overview')) return <Navigate to={canAccess(me.role, 'pos') ? '/pos' : '/inventory'} replace />;
  if (!storeId) return <div className="page"><EmptyState icon={Package} title="Create your first store">Add a store to see sales and stock.</EmptyState></div>;

  const names = new Map((products.data ?? []).flatMap((p) => p.variants.map((v) => [v.id, p.variants.length > 1 ? `${p.name} — ${v.name}` : p.name] as const)));
  const low = (inventory.data ?? []).filter((i) => i.onHand <= (i.lowStockThreshold ?? 5)).sort((a, b) => a.onHand - b.onHand).slice(0, 6);
  const days = Array.from({ length: 7 }, (_, i) => isoDay(addDays(new Date(), i - 6)));
  const byDay = new Map((summary.data?.byDay ?? []).map((d) => [d.date, d.amountMinor]));
  const max = Math.max(1, ...days.map((d) => byDay.get(d) ?? 0));
  const store = me?.stores.find((s) => s.id === storeId);
  // Team and printer can't be detected cheaply, so they stay pending until dismissed. Email verification has its own banner.
  const checklist: GettingStartedItem[] = products.data && me?.organization ? [
    { id: 'products', done: products.data.length > 0, label: 'Add your products', to: '/products' },
    { id: 'receipts', done: !!me.organization.receiptTemplate, label: 'Polish your receipts', to: settingsHref('receipt') },
    { id: 'team', done: false, label: 'Invite your team', to: settingsHref('team') },
    { id: 'printer', done: false, label: 'Pair a receipt printer', to: settingsHref('prefs') },
  ] : [];

  return (
    <div className="page">
      <PageHead eyebrow={store?.name} title={`Good to see you${me ? `, ${me.user.name.split(' ')[0]}` : ''}`} subtitle={mode === 'demo' ? "Your sample store at a glance. Explore, try things, make it yours." : "Your store at a glance. Sales, stock and the day ahead."}
        actions={<><Link className="sf-btn sf-btn-secondary" to="/products"><Package size={18} aria-hidden />Add product</Link><Link className="sf-btn sf-btn-primary" to="/pos"><ScanBarcode size={18} aria-hidden />Open register</Link></>} />
      {mode === 'live' && me?.role === 'owner' && me.organization ? <GettingStarted items={checklist} orgId={me.organization.id} /> : null}
      <section className="merchant-welcome" aria-label="Your workspace">
        <div><span className="eyebrow">READY WHEN YOU ARE</span><h2>A new day. A world of possibility.</h2><p>Keep your counter moving and your business in view.</p><Link className="welcome-link" to="/pos">Go to your register <ArrowUpRight size={16} aria-hidden /></Link></div>
        <img src="/artwork/obsidian-retail.svg" alt="" width="180" height="270" loading="lazy" />
      </section>
      <div className="grid-stats">
        <Stat icon={TrendingUp} label="Sales today" help="Gross sales so far today, compared with all of yesterday." delta={todayQ.data && yQ.data ? <Delta current={todayQ.data.grossSalesMinor} previous={yQ.data.grossSalesMinor} label="yesterday" /> : undefined} value={todayQ.data ? fmt(todayQ.data.grossSalesMinor) : todayQ.isError ? '—' : '…'} note={todayQ.data ? `${todayQ.data.orderCount} order${todayQ.data.orderCount === 1 ? '' : 's'}` : undefined} />
        <Stat icon={ShoppingBag} label="Gross profit (7 days)" help="Net revenue minus the cost of goods sold, compared with the 7 days before." delta={summary.data && prev.data ? <Delta current={summary.data.grossProfitMinor ?? summary.data.grossMarginMinor ?? 0} previous={prev.data.grossProfitMinor ?? prev.data.grossMarginMinor ?? 0} label="the previous 7 days" /> : undefined} value={summary.data ? fmt(summary.data.grossProfitMinor ?? summary.data.grossMarginMinor ?? summary.data.netSalesMinor) : summary.isError ? '—' : '…'} note={summary.data ? `${((summary.data.grossMarginBps ?? 0) / 100).toFixed(1)}% ex-tax · ${summary.data.orderCount} orders` : undefined} />
        <Stat icon={Package} label="Inventory asset value" help="What the stock on hand cost you. Retail value is what it would sell for." value={valuation.data ? fmt(valuation.data.totalCostMinor) : valuation.isError ? '—' : can('reports:read') ? '…' : '—'} note={valuation.data ? `${valuation.data.totalUnits} units · Retail ${fmt(valuation.data.totalRetailMinor)}` : undefined} />
        <Stat icon={Undo2} label="Refunds (7 days)" help="Money handed back to customers. Lower is better." delta={summary.data && prev.data ? <Delta current={summary.data.refundsMinor} previous={prev.data.refundsMinor} invert label="the previous 7 days" /> : undefined} value={summary.data ? fmt(summary.data.refundsMinor) : summary.isError ? '—' : '…'} note={summary.data?.shrinkageMinor ? `Shrinkage ${fmt(summary.data.shrinkageMinor)}` : summary.data ? `Avg order ${fmt(summary.data.averageOrderMinor)}` : undefined} />
      </div>
      {summary.isError ? <ErrorPanel error={summary.error} onRetry={() => void summary.refetch()} /> : null}
      <div className="grid-2">
        <Panel title="Sales, last 7 days" description="Gross sales per day">
          {summary.isPending ? <div className="sf-skeleton" style={{ height: 200 }} /> : !summary.data?.byDay?.length ? (
            <Banner tone="info" title="Daily breakdown unavailable">The current commerce API returns verified period totals but not a daily revenue series. Showing zero-value bars would be misleading.</Banner>
          ) : (
            <>
              <div className="bars" role="img" aria-label={`Bar chart of daily sales. ${days.map((d) => `${d}: ${fmt(byDay.get(d) ?? 0)}`).join('; ')}`}>
                {days.map((d) => <div key={d} className="bar"><span className="mono" style={{ fontSize: 10 }}>{byDay.get(d) ? fmt(byDay.get(d)!) : ''}</span><div className="bar-fill" style={{ height: `${Math.max(2, ((byDay.get(d) ?? 0) / max) * 150)}px` }} /><span>{new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}</span></div>)}
              </div>
            </>
          )}
        </Panel>
        <Panel title="Needs attention" description="Stock to reorder or move" help="Out of stock and low items are ready to reorder. “Not selling” items have stock on hand but made no sales in the last 30 days." actions={<Link className="link" to="/reports?tab=stock">Full stock health</Link>}>
          {health.data ? (
            health.data.out.items + health.data.low.items + health.data.dead.items === 0 ? <p className="muted">Everything is in stock and selling.</p> : (
              <>
                <ul className="insight-list" style={{ marginBottom: 12 }}>
                  <li><span>Out of stock</span><strong><StatusBadge tone={health.data.out.items ? 'danger' : 'neutral'}>{health.data.out.items}</StatusBadge></strong></li>
                  <li><span>Running low</span><strong><StatusBadge tone={health.data.low.items ? 'warn' : 'neutral'}>{health.data.low.items}</StatusBadge></strong></li>
                  <li><span>Not selling ({fmt(health.data.dead.costMinor)} tied up)</span><strong><StatusBadge tone="neutral">{health.data.dead.items}</StatusBadge></strong></li>
                </ul>
                <ul className="list">{health.data.rows.filter((r) => r.status === 'out' || r.status === 'low').slice(0, 4).map((r) => <li key={`${r.storeId}:${r.variantId}`}><span>{r.productName}{r.variantName && r.variantName !== 'Default' ? ` · ${r.variantName}` : ''}</span><StatusBadge tone={r.onHand <= 0 ? 'danger' : 'warn'}>{r.onHand <= 0 ? 'Out' : `${r.onHand} left`}</StatusBadge></li>)}</ul>
              </>
            )
          ) : health.isError || !can('reports:read') ? (
            inventory.isPending ? <div className="sf-skeleton" style={{ height: 120 }} /> : inventory.isError ? <ErrorPanel error={inventory.error} /> : low.length === 0 ? <p className="muted">Everything is well stocked.</p> : (
              <ul className="list">{low.map((i) => <li key={i.variantId}><span>{names.get(i.variantId) ?? 'Item'}</span><StatusBadge tone={i.onHand <= 0 ? 'danger' : 'warn'}>{i.onHand <= 0 ? 'Out' : `${i.onHand} left`}</StatusBadge></li>)}</ul>
            )
          ) : <div className="sf-skeleton" style={{ height: 120 }} />}
        </Panel>
      </div>
      <Panel title="Recent activity" description="Latest orders in this store" flush actions={<Link className="link" to="/orders">All orders</Link>}>
        <QueryBoundary query={orders}>{(rows) => (
          <DataGrid<Order> caption="Recent orders" rows={[...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6)} rowKey={(o) => o.id} emptyTitle="No sales yet" emptyBody="Orders appear here as soon as the server records them."
            columns={[
              { key: 'n', header: 'Order', render: (o) => <Link className="link" to={`/orders/${o.id}`}>{o.number}</Link> },
              { key: 'w', header: 'When', render: (o) => formatDateTime(o.createdAt) },
              { key: 'c', header: 'Customer', render: (o) => o.customerName ?? <span className="muted">Walk-in</span> },
              { key: 's', header: 'Status', render: (o) => <StatusBadge tone={statusTone(o.status)}>{o.status.replace('_', ' ')}</StatusBadge> },
              { key: 't', header: 'Total', align: 'right', render: (o) => fmt(o.totalMinor) },
            ]} />
        )}</QueryBoundary>
      </Panel>
      {!can('reports:read') ? <Banner tone="info">Some figures are hidden for your role.</Banner> : null}
    </div>
  );
}

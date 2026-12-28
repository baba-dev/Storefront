import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Search, Store } from 'lucide-react';
import { Banner, Button, EmptyState, LoadingBlock, Panel, SearchInput, StatusBadge, Table } from '@storefront/ui';
import type { ShopOrderStatusValue } from '@storefront/contracts';
import { shopAdminApi } from '../../api/shop-admin';
import { formatMoney } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel } from '../../components/QueryBoundary';
import { LiveOnly } from './ShopAdminGate';
import { useDemoShopOutlet } from './useDemoOutlet';
import type { AdminShopOrder } from './shop-admin-types';
import { ORDER_STATUSES, ageLabel, fulfilmentLabel, paymentStateLabel, paymentStateTone, preferenceLabel, statusLabel, statusTone, whenLabel } from './shop-order-labels';
import './shop-admin.css';

export function OnlineOrders() { return <LiveOnly><OnlineOrdersList /></LiveOnly>; }

function OnlineOrdersList() {
  const { locale } = useMoney();
  const demoShop = useDemoShopOutlet();
  const navigate = useNavigate();
  const [status, setStatus] = useState<ShopOrderStatusValue | 'all'>('all');
  const [q, setQ] = useState('');
  const orders = useInfiniteQuery({
    queryKey: ['shop-orders', status], initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => shopAdminApi.listOrders({ status: status === 'all' ? null : status, cursor: pageParam, limit: 30 }),
    getNextPageParam: (last) => last.page.cursor,
  });
  const loaded = useMemo(() => orders.data?.pages.flatMap((p) => p.data) ?? [], [orders.data]);
  // The list endpoint filters by status only, so the search narrows the orders already loaded.
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? loaded.filter((o) => `${o.code} ${o.customerName} ${o.customerPhone}`.toLowerCase().includes(needle)) : loaded;
  }, [loaded, q]);

  // An order is open until it is completed or cancelled; its items are already out of the stock count while still on the shelf.
  const hasOpen = loaded.some((o) => o.status !== 'completed' && o.status !== 'cancelled');

  return (
    <div className="page">
      <PageHead art="basket" title="Online orders" subtitle="Orders placed through your public shop. Stock is held for each order until you cancel it."
        actions={demoShop ? <a className="sf-btn sf-btn-secondary" href={`/shop/demo/${demoShop}`}>Open this outlet's demo shop</a> : undefined} />
      {demoShop ? <Banner tone="demo" title="Demo orders">These orders come from this outlet's demo shop in this browser. Place one there, then come back to confirm payment or cancel it. Nothing is real, and they are cleared after 24 hours or when you reset the demo.</Banner> : null}
      {hasOpen ? <Banner tone="info">Reserved items are already taken out of your stock count. When you count the shelf, add back the items from open online orders, or set them aside first.</Banner> : null}
      <Panel flush>
        <div className="toolbar" style={{ display: 'grid', gap: 12 }}>
          <SearchInput icon={<Search size={18} aria-hidden />} aria-label="Search loaded orders by code, customer or phone" placeholder="Search code, customer or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="chips" role="group" aria-label="Filter by status">
            {(['all', ...ORDER_STATUSES] as const).map((s) => (
              <button key={s} type="button" className="chip" aria-pressed={status === s} onClick={() => setStatus(s)}>{s === 'all' ? 'All' : statusLabel[s]}</button>
            ))}
          </div>
        </div>
        {orders.isPending ? <LoadingBlock rows={5} label="Loading online orders" /> : orders.isError && !orders.data ? (
          <div style={{ padding: 16 }}><ErrorPanel error={orders.error} onRetry={() => void orders.refetch()} /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Store} title={q.trim() ? 'No matching orders' : status === 'all' ? 'No online orders yet' : `No ${statusLabel[status].toLowerCase()} orders`}>
            {q.trim() ? 'Try a different code or name, or load more orders.' : status === 'all' ? 'When a shopper places an order from your shop it appears here.' : 'Orders with this status will show up here.'}
          </EmptyState>
        ) : (
          <>
            <Table caption="Online orders">
              <thead><tr>
                <th scope="col">Order</th><th scope="col">Customer</th><th scope="col">Fulfilment</th><th scope="col">Payment</th>
                <th scope="col">Status</th><th scope="col" className="sf-right">Total</th><th scope="col">Placed</th>
              </tr></thead>
              <tbody className="shop-orders-body">
                {rows.map((o) => <OrderRow key={o.id} o={o} fmt={(n) => formatMoney(n, o.currency, locale)} onOpen={() => navigate(`/online-orders/${o.id}`)} />)}
              </tbody>
            </Table>
            <div className="sf-table-foot row-between">
              <span>{rows.length} order{rows.length === 1 ? '' : 's'}{q.trim() ? ' match' : ' loaded'}</span>
              {orders.hasNextPage ? <Button size="sm" variant="secondary" loading={orders.isFetchingNextPage} onClick={() => void orders.fetchNextPage()}>Load more</Button> : null}
            </div>
          </>
        )}
      </Panel>
      {orders.isError && orders.data ? <Banner tone="danger" title={orders.isFetchNextPageError ? 'Could not load more orders' : 'Could not refresh the list'} actions={<Button size="sm" variant="secondary" onClick={() => void (orders.isFetchNextPageError ? orders.fetchNextPage() : orders.refetch())}>Try again</Button>}>The orders already loaded are still shown.</Banner> : null}
    </div>
  );
}

function OrderRow({ o, fmt, onOpen }: { o: AdminShopOrder; fmt: (n: number) => string; onOpen: () => void }) {
  return (
    <tr data-clickable="true" onClick={onOpen}>
      <td data-label="Order"><Link className="link" to={`/online-orders/${o.id}`} onClick={(e) => e.stopPropagation()} aria-label={`Order ${o.code}, ${statusLabel[o.status]}`}>{o.code}</Link></td>
      <td data-label="Customer"><span className="cell-strong">{o.customerName}</span><span className="cell-sub">{o.customerPhone}</span></td>
      <td data-label="Fulfilment">{fulfilmentLabel[o.fulfilment]}</td>
      <td data-label="Payment"><span>{preferenceLabel[o.paymentPreference]}</span><span className="cell-sub"><StatusBadge tone={paymentStateTone(o.paymentState)}>{paymentStateLabel[o.paymentState]}</StatusBadge></span></td>
      <td data-label="Status"><StatusBadge tone={statusTone(o.status)}>{statusLabel[o.status]}</StatusBadge></td>
      <td data-label="Total" className="sf-right">{fmt(o.totalMinor)}</td>
      <td data-label="Placed" title={whenLabel(o.createdAt)}>{ageLabel(o.createdAt)}</td>
    </tr>
  );
}

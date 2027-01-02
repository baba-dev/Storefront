import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Mail, MapPin, Phone } from 'lucide-react';
import { Banner, Button, LoadingBlock, Panel, StatusBadge, Table, useToast } from '@storefront/ui';
import { shopAdminApi } from '../../api/shop-admin';
import { StorefrontApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { formatMoney } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel } from '../../components/QueryBoundary';
import { LiveOnly } from './ShopAdminGate';
import { CancelOrderDialog, ConfirmPaymentDialog } from './OrderDialogs';
import type { AdminShopOrderDetail } from './shop-admin-types';
import { NEW_ORDERS_KEY } from './useNewOnlineOrders';
import {
  advanceLabel, fulfilmentLabel, nextStatus, pathFor, paymentStateLabel, paymentStateTone, preferenceLabel, statusLabel, statusTone, whenLabel,
} from './shop-order-labels';
import './shop-admin.css';

export function OnlineOrderDetail() { return <LiveOnly title="Online order"><Detail /></LiveOnly>; }

function Detail() {
  const { id = '' } = useParams();
  const { locale } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const [dialog, setDialog] = useState<'confirm' | 'cancel' | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['shop-order', id], queryFn: () => shopAdminApi.getOrder(id) });

  const topRef = useRef<HTMLDivElement>(null);
  const inv = (...keys: string[]) => keys.map((k) => qc.invalidateQueries({ queryKey: [k] }));
  const refreshLists = () => Promise.all([qc.invalidateQueries({ queryKey: ['shop-orders'] }), qc.invalidateQueries({ queryKey: NEW_ORDERS_KEY })]);
  // Cancelling gives stock back; confirming creates a sale. Other screens may hold a fresh-looking copy (default staleTime 30s).
  const stockKeys = ['inventory-full', 'inventory', 'movements', 'valuation'], saleKeys = ['orders', 'report'];
  const adopt = (o: AdminShopOrderDetail, kind: 'status' | 'confirm' | 'cancel') => {
    qc.setQueryData(['shop-order', id], o);
    void refreshLists();
    if (kind === 'cancel') void Promise.all(inv(...stockKeys));
    if (kind === 'confirm') void Promise.all(inv(...saleKeys));
  };
  // The server may have changed either side, so refresh both.
  const stale = () => { void q.refetch(); void refreshLists(); void Promise.all(inv(...stockKeys, ...saleKeys)); };
  // The opener button disappears on success; hand focus to the top of the page instead of dropping it on <body>.
  const settled = () => { window.setTimeout(() => topRef.current?.focus(), 0); };

  if (!q.data) return q.isPending ? <div className="page"><LoadingBlock rows={6} label="Loading online order" /></div> : (
    <div className="page">
      <Link className="link row" to="/online-orders"><ArrowLeft size={16} aria-hidden /> Online orders</Link>
      <ErrorPanel error={q.error} onRetry={() => void q.refetch()} />
    </div>
  );
  const o = q.data;
  const fmt = (n: number) => formatMoney(n, o.currency, locale);
  const next = o.status === 'cancelled' ? null : nextStatus(o.status, o.fulfilment);
  const paid = o.paymentState === 'confirmed' || !!o.orderId;
  const cancelled = o.status === 'cancelled';
  const tax = o.totalMinor - o.subtotalMinor - o.deliveryFeeMinor;

  const advance = async () => {
    if (!next || advancing) return;
    setAdvancing(true); setError(null);
    try { adopt(await shopAdminApi.setStatus(o.id, next), 'status'); toast.show(`Order ${o.code} is now ${statusLabel[next].toLowerCase()}`); }
    catch (e) {
      const f = describeError(e);
      setError(e instanceof StorefrontApiError && e.code === 'INVALID_STATUS_TRANSITION' ? 'This order changed somewhere else, so that step is no longer valid. The page has been refreshed.' : f.message);
      void q.refetch();
    } finally { setAdvancing(false); }
  };

  return (
    <div className="page">
      <Link className="link row" to="/online-orders" style={{ width: 'fit-content' }}><ArrowLeft size={16} aria-hidden /> Online orders</Link>
      <div ref={topRef} tabIndex={-1} style={{ outline: 'none' }}>
      <PageHead art="basket" title={`Order ${o.code}`} subtitle={`Placed ${whenLabel(o.createdAt)} · ${fulfilmentLabel[o.fulfilment]} · ${preferenceLabel[o.paymentPreference]}`}
        actions={<div className="row"><StatusBadge tone={statusTone(o.status)}>{statusLabel[o.status]}</StatusBadge><StatusBadge tone={paymentStateTone(o.paymentState)}>{paymentStateLabel[o.paymentState]}</StatusBadge></div>} />
      </div>
      {q.isRefetchError ? <Banner tone="warn" title="Could not refresh this order">What you see may be out of date. <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>Try again</Button></Banner> : null}
      {error ? <Banner tone="danger" title="That did not go through">{error}</Banner> : null}
      <div className="grid-2">
        <div className="stack">
          <Panel title="Items" flush>
            <Table caption="Items in this order">
              <thead><tr><th scope="col">Item</th><th scope="col" className="sf-right">Qty</th><th scope="col" className="sf-right">Price</th><th scope="col" className="sf-right">Line total</th></tr></thead>
              <tbody className="shop-items-body">
                {o.items.map((i) => (
                  <tr key={i.id}>
                    <td><span className="cell-strong">{i.name}</span>{i.sku ? <span className="cell-sub">{i.sku}</span> : null}</td>
                    <td className="sf-right">{i.quantity}</td><td className="sf-right">{fmt(i.unitPriceMinor)}</td><td className="sf-right">{fmt(i.lineTotalMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <dl className="shop-totals">
              <div><dt>Subtotal</dt><dd>{fmt(o.subtotalMinor)}</dd></div>
              {o.deliveryFeeMinor > 0 ? <div><dt>Delivery</dt><dd>{fmt(o.deliveryFeeMinor)}</dd></div> : null}
              {tax > 0 ? <div><dt>Tax</dt><dd>{fmt(tax)}</dd></div> : null}
              <div className="shop-total"><dt>Total</dt><dd>{fmt(o.totalMinor)}</dd></div>
            </dl>
          </Panel>
          <Panel title="Progress" description={cancelled ? 'This order was cancelled and its reserved stock was released.' : `Each step moves the order one stage along the ${o.fulfilment === 'delivery' ? 'delivery' : 'pickup'} path.`}>
            <ol className="shop-steps" aria-label="Order progress">
              {pathFor(o.fulfilment).map((s) => {
                const at = pathFor(o.fulfilment).indexOf(o.status);
                const i = pathFor(o.fulfilment).indexOf(s);
                const state = cancelled ? 'todo' : i < at ? 'done' : i === at ? 'current' : 'todo';
                return <li key={s} data-state={state} aria-current={state === 'current' ? 'step' : undefined}><span className="shop-step-dot" aria-hidden>{state === 'done' ? <Check size={14} /> : i + 1}</span><span>{statusLabel[s]}<span className="sf-sr-only">{state === 'done' ? ' (done)' : state === 'current' ? ' (current)' : ''}</span></span></li>;
              })}
            </ol>
            {cancelled ? <div style={{ marginTop: 12 }}><StatusBadge tone="danger">Cancelled</StatusBadge></div> : null}
            <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>Last updated {whenLabel(o.updatedAt)}.</p>
          </Panel>
        </div>
        <div className="stack">
          <Panel title="Actions">
            <div className="stack" style={{ gap: 10 }}>
              {next ? <Button loading={advancing} onClick={() => void advance()}>{advanceLabel[next] ?? `Mark as ${statusLabel[next].toLowerCase()}`}</Button> : null}
              {next && (next === 'shipped' || next === 'ready') ? <span className="sf-hint">The shopper is emailed when you do this, if they gave an address and email is set up.</span> : null}
              {!paid && !cancelled ? <Button variant={next ? 'secondary' : 'primary'} onClick={() => setDialog('confirm')}>Confirm payment</Button> : null}
              {!paid && !cancelled ? <Button variant="danger-quiet" onClick={() => setDialog('cancel')}>Cancel order</Button> : null}
              {cancelled ? <span className="muted">No further actions: this order is cancelled.</span> : null}
              {!next && !cancelled && paid ? <span className="muted">This order is complete.</span> : null}
            </div>
          </Panel>
          <Panel title="Payment">
            <div className="stack" style={{ gap: 8 }}>
              <div className="row"><StatusBadge tone={paymentStateTone(o.paymentState)}>{paymentStateLabel[o.paymentState]}</StatusBadge></div>
              <span className="muted">Shopper chose: {preferenceLabel[o.paymentPreference]}</span>
              {o.orderId ? (
                <>
                  <Link className="link" to={`/orders/${o.orderId}`}>View the sale for this order</Link>
                  <span className="sf-hint">Payment was recorded as a normal sale. Cash taken for an online order sits outside register shifts, so it is not part of any drawer's expected cash.</span>
                </>
              ) : <span className="sf-hint">{cancelled ? 'No payment was confirmed.' : 'Nothing is marked as received until you confirm the payment yourself.'}</span>}
            </div>
          </Panel>
          <Panel title="Customer">
            <div className="stack" style={{ gap: 8 }}>
              <span className="cell-strong">{o.customerName}</span>
              <a className="link row" href={`tel:${o.customerPhone.replace(/[^+\d]/g, '')}`}><Phone size={16} aria-hidden />{o.customerPhone}</a>
              {o.customerEmail ? <a className="link row" href={`mailto:${o.customerEmail}`}><Mail size={16} aria-hidden />{o.customerEmail}</a> : <span className="muted">No email given</span>}
              {o.fulfilment === 'delivery' && o.address ? (
                <address className="shop-address"><MapPin size={16} aria-hidden /><span>{[o.address.line1, o.address.line2, [o.address.city, o.address.state].filter(Boolean).join(', '), o.address.pincode].filter(Boolean).join('\n')}</span></address>
              ) : <span className="muted">Pickup from the store. No delivery address.</span>}
            </div>
          </Panel>
        </div>
      </div>
      <ConfirmPaymentDialog order={o} open={dialog === 'confirm'} onClose={() => setDialog(null)} onDone={(updated) => { adopt(updated, 'confirm'); setDialog(null); settled(); }} onStale={stale} />
      <CancelOrderDialog order={o} open={dialog === 'cancel'} onClose={() => setDialog(null)} onDone={(updated) => { adopt(updated, 'cancel'); setDialog(null); settled(); }} onStale={stale} />
    </div>
  );
}

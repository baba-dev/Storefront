import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router';
import type { ShopOrderStatus, ShopOrderStatusValue } from '@storefront/contracts';
import { StorefrontApiError } from '../../lib/api';
import { recallPlaced } from '../checkout-storage';
import { useDemoControls, useShopApi, useShopConfig, useShopMoney } from '../shop-context';
import { useShopPageTitle } from '../use-page-title';

export const ORDER_POLL_MS = 30_000;

const STATUS_LABEL: Record<ShopOrderStatusValue, string> = {
  new: 'Received', confirmed: 'Accepted', packed: 'Packed', shipped: 'On its way', ready: 'Ready for pickup', completed: 'Completed', cancelled: 'Cancelled',
};

/** Only a upi: link may be offered as a payment button; anything else is dropped rather than rendered as a clickable href. */
function upiParts(uri: string | null): { href: string; id: string } | null {
  if (!uri || !/^upi:\/\/pay\?/i.test(uri)) return null;
  const id = new URLSearchParams(uri.slice(uri.indexOf('?') + 1)).get('pa');
  return id ? { href: uri, id } : null;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [message, setMessage] = useState('');
  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(value);
      setMessage(`${label} copied`);
    } catch {
      setMessage(`Could not copy. Select the ${label.toLowerCase()} and copy it.`);
    }
  };
  return (
    <div className="shop-copy-row">
      <div><span className="shop-muted">{label}</span><code className="shop-code">{value}</code></div>
      <button type="button" className="shop-btn shop-btn-ghost shop-btn-sm-inline" onClick={() => void copy()} aria-label={`Copy ${label}`}>Copy</button>
      <p className="shop-copy-msg" role="status" aria-live="polite">{message}</p>
    </div>
  );
}

function PaymentPanel({ order, code, placed }: { order: ShopOrderStatus; code: string; placed: ReturnType<typeof recallPlaced> }) {
  const money = useShopMoney();
  const config = useShopConfig();
  if (order.status === 'cancelled') return null;
  const preference = placed?.paymentPreference;
  if (order.paymentState === 'confirmed') {
    return <section className="shop-panel is-ok" aria-labelledby="pay-h"><h2 id="pay-h">Payment</h2><p>The shop has confirmed your payment of <strong>{money(order.totalMinor)}</strong>. Thank you.</p></section>;
  }
  if (!preference) {
    // Opened on another device or after the tab was closed: the payment choice is not in the status answer, so stay general.
    return (
      <section className="shop-panel" aria-labelledby="pay-h">
        <h2 id="pay-h">How to pay</h2>
        <p>Your total is <strong>{money(order.totalMinor)}</strong>. Pay the way you chose when you ordered, and quote the order code <strong>{code}</strong>. The shop confirms your payment by hand.</p>
        <CopyRow label="Order code" value={code} />
        {config.contactText && <p className="shop-muted shop-fine">Need the shop&rsquo;s payment details? See the contact information at the bottom of the page.</p>}
      </section>
    );
  }
  const upi = upiParts(placed?.upiUri ?? null);
  if (preference === 'cod') {
    return (
      <section className="shop-panel" aria-labelledby="pay-h">
        <h2 id="pay-h">How to pay</h2>
        <p>{order.fulfilment === 'delivery' ? 'Keep' : 'Bring'} <strong>{money(order.totalMinor)}</strong> in cash{order.fulfilment === 'delivery' ? ' ready for when your order arrives' : ' when you collect your order'}. The shop confirms your payment when it receives the cash.</p>
      </section>
    );
  }
  if (preference === 'pickup') {
    return (
      <section className="shop-panel" aria-labelledby="pay-h">
        <h2 id="pay-h">How to pay</h2>
        <p>Pay <strong>{money(order.totalMinor)}</strong> at the shop when you collect your order. The shop confirms your payment then.</p>
      </section>
    );
  }
  return (
    <section className="shop-panel" aria-labelledby="pay-h">
      <h2 id="pay-h">Pay by UPI</h2>
      <p>Send <strong>{money(order.totalMinor)}</strong> with any UPI app, and include the order code <strong>{code}</strong> in the note so the shop can match it.</p>
      {upi ? (
        <>
          <a className="shop-btn shop-btn-block-sm" href={upi.href}>Open my UPI app</a>
          <p className="shop-muted shop-fine">On a computer, the button may do nothing. Use the UPI ID below in your phone&rsquo;s UPI app instead.</p>
          <CopyRow label="UPI ID" value={upi.id} />
        </>
      ) : (
        <p className="shop-muted">The payment link was only shown on the device where you placed the order. {config.contactText ? 'Contact the shop for its UPI details.' : 'Please contact the shop for its UPI details.'}</p>
      )}
      <CopyRow label="Order code" value={code} />
      <p className="shop-muted shop-fine">After you pay, the shop checks and confirms it by hand. This page updates by itself.</p>
    </section>
  );
}

/** Demo orders: no payment instructions at all, just an honest explanation and a way to play the shop owner. */
function DemoPanel({ order }: { order: ShopOrderStatus }) {
  const demo = useDemoControls();
  if (order.status === 'cancelled') return null;
  const confirmed = order.paymentState === 'confirmed';
  return (
    <section className="shop-panel shop-demo-panel" aria-labelledby="demo-pay-h">
      <h2 id="demo-pay-h">Demo order</h2>
      <p>{confirmed ? 'The shop owner confirmed this order in the demo. No real payment happened and no goods are on their way.' : 'Nothing was ordered and no payment is needed. This page only shows what a shopper would see.'}</p>
      {demo && (
        <>
          <a className="shop-btn" href={`/demo/${demo.slug}?next=/online-orders`}>See this order as the shop owner</a>
          <p className="shop-muted shop-fine">Demo only. In a real shop, the shopkeeper confirms a payment by hand. Open the demo as the shop owner to confirm or cancel this order.</p>
        </>
      )}
    </section>
  );
}

function Headline({ order, demo }: { order: ShopOrderStatus; demo: boolean }) {
  if (demo && order.status !== 'cancelled') {
    return order.paymentState === 'confirmed'
      ? <><h1 id="order-h">Demo order confirmed</h1><p className="shop-lead">Demo only: your order status is <strong>{STATUS_LABEL[order.status]}</strong>.</p></>
      : <><h1 id="order-h">Demo order received</h1><p className="shop-lead">Demo only: this order is not real. Your order status: <strong>{STATUS_LABEL[order.status]}</strong>.</p></>;
  }
  if (order.status === 'cancelled') return (
    <><h1 id="order-h">Order cancelled</h1><p className="shop-lead">This order was cancelled. If you have already sent money, please contact the shop.</p></>
  );
  if (order.paymentState === 'confirmed') {
    return <><h1 id="order-h">Payment confirmed</h1><p className="shop-lead">Your order status: <strong>{STATUS_LABEL[order.status]}</strong>.</p></>;
  }
  return <><h1 id="order-h">Order received</h1><p className="shop-lead">Waiting for the shop to confirm your payment. Your order status: <strong>{STATUS_LABEL[order.status]}</strong>.</p></>;
}

function NotFound({ demo }: { demo: boolean }) {
  useShopPageTitle('Order not found');
  if (demo) {
    // Demo orders are forgotten after 24 hours or on a demo reset: say so instead of blaming the link.
    return (
      <section className="shop-page shop-center" aria-labelledby="order-h">
        <div className="shop-state">
          <h1 id="order-h">We couldn&rsquo;t find this order</h1>
          <p className="shop-muted">Demo orders are kept in this browser for 24 hours, and a demo reset forgets them sooner, so this order is no longer here. Start a new demo order from the shop.</p>
          <Link to="/products" className="shop-btn">Back to the demo shop</Link>
        </div>
      </section>
    );
  }
  return (
    <section className="shop-page shop-center" aria-labelledby="order-h">
      <div className="shop-state">
        <h1 id="order-h">We couldn&rsquo;t find this order</h1>
        <p className="shop-muted">Check that you opened the full link from your order confirmation. The link is private to you and includes a secret part after the #.</p>
        <Link to="/products" className="shop-btn">Back to the shop</Link>
      </div>
    </section>
  );
}

export function OrderPage({ pollMs = ORDER_POLL_MS }: { pollMs?: number }) {
  const shopApi = useShopApi();
  const { code = '' } = useParams();
  const { hash } = useLocation();
  const config = useShopConfig();
  const money = useShopMoney();
  const token = hash.replace(/^#/, '');
  const demoControls = useDemoControls();
  const demo = demoControls !== null;
  const queryClient = useQueryClient();
  const placed = useRef(recallPlaced(code)).current;
  useShopPageTitle('Your order');

  const query = useQuery({
    queryKey: ['shop', 'order', code, token],
    enabled: !!code && !!token,
    queryFn: ({ signal }) => shopApi.orderStatus(code, token, signal),
    // Stops once the order can no longer change. TanStack pauses interval refetches in a hidden tab and refetches on return.
    refetchInterval: (q) => {
      const done = q.state.data && (q.state.data.status === 'cancelled' || q.state.data.status === 'completed');
      const gone = q.state.error instanceof StorefrontApiError && q.state.error.status >= 400 && q.state.error.status < 500;
      return done || gone ? false : pollMs;
    },
    refetchOnWindowFocus: true, staleTime: 0,
    retry: (n, e) => !(e instanceof StorefrontApiError && e.status >= 400 && e.status < 500) && n < 2,
  });

  // The merchant demo confirms or cancels demo orders in another page (possibly another tab): follow its writes to the shared store.
  const demoSlug = demoControls?.slug;
  useEffect(() => {
    if (!demoSlug) return undefined;
    let stopped = false;
    let off: (() => void) | undefined;
    // Loaded only in a demo, so the live shop never downloads the demo order store. The refetch on subscribing covers a change made in between.
    void import('../../lib/demo-shop-orders').then(({ subscribeDemoShopOrders }) => {
      if (stopped) return;
      const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['shop', 'order'] }); };
      off = subscribeDemoShopOrders(demoSlug, refresh);
      refresh();
    });
    return () => { stopped = true; off?.(); };
  }, [demoSlug, queryClient]);

  if (!code || !token) return <NotFound demo={demo} />;
  if (query.error instanceof StorefrontApiError && query.error.status === 404) return <NotFound demo={demo} />;
  if (!query.data) {
    if (query.error) {
      return (
        <section className="shop-page shop-center" aria-labelledby="order-h">
          <div className="shop-state" role="alert">
            <h1 id="order-h">We couldn&rsquo;t load your order</h1>
            <p className="shop-muted">Check your connection and try again. Your order is safe.</p>
            <button type="button" className="shop-btn" onClick={() => void query.refetch()}>Try again</button>
          </div>
        </section>
      );
    }
    return <section className="shop-page" aria-labelledby="order-h"><h1 id="order-h" className="sf-sr-only">Your order</h1><p className="shop-loading" role="status"><span className="shop-spinner" aria-hidden="true" />Loading your order…</p></section>;
  }

  const order = query.data;
  const itemsTotal = order.items.reduce((n, i) => n + i.lineTotalMinor, 0);
  return (
    <section className="shop-page shop-order" aria-labelledby="order-h">
      <p className="shop-eyebrow">Order {order.code}</p>
      <div role="status" aria-live="polite" aria-atomic="true" className="shop-order-head"><Headline order={order} demo={demo} /></div>

      <div className="shop-order-grid">
        {demo ? <DemoPanel order={order} /> : <PaymentPanel order={order} code={order.code} placed={placed} />}
        <section className="shop-panel" aria-labelledby="items-h">
          <h2 id="items-h">Your items</h2>
          <ul className="shop-mini-lines is-priced">
            {order.items.map((i, n) => <li key={n}><span>{i.name} <span className="shop-muted">× {i.quantity}</span></span><span>{money(i.lineTotalMinor)}</span></li>)}
          </ul>
          <dl className="shop-totals-dl">
            <div><dt>Items</dt><dd>{money(itemsTotal)}</dd></div>
            <div><dt>{order.fulfilment === 'pickup' ? 'Pickup' : 'Delivery'}</dt><dd>{order.deliveryFeeMinor === 0 ? 'Free' : money(order.deliveryFeeMinor)}</dd></div>
            <div className="shop-totals-grand"><dt>Total</dt><dd>{money(order.totalMinor)}</dd></div>
          </dl>
          <p className="shop-muted shop-fine">{demo ? 'Demo orders are kept in this browser for 24 hours. Nothing is sent anywhere.' : 'Keep this page\u2019s link so you can come back to this order. If you gave an email address, the shop may also send the link there.'}</p>
        </section>
      </div>
      <p className="shop-muted shop-fine">
        <button type="button" className="shop-link-btn" onClick={() => { if (!query.isFetching) void query.refetch(); }} aria-disabled={query.isFetching || undefined}>{query.isFetching ? 'Checking…' : 'Check for updates'}</button>
        {' '}· Updates every 30 seconds while this page is open.{config.contactText ? ' Questions? See the contact details at the bottom of the page.' : ''}
      </p>
    </section>
  );
}

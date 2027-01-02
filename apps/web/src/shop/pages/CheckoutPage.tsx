import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import type { ShopFulfilment, ShopOrderRequest, ShopPaymentPreference } from '@storefront/contracts';
import { StorefrontApiError } from '../../lib/api';
import { useCart } from '../cart';
import { buildOrderRequest, emptyForm, paymentOptions, validateCheckout, type CheckoutForm } from '../checkout-model';
import { clearPending, fingerprint, forgetKey, keyFor, markPending, readPending, rememberPlaced, type Pending } from '../checkout-storage';
import { CartLineRow } from '../components/CartLineRow';
import { ChoiceGroup, Field } from '../components/Field';
import { OrderEstimateBox } from '../components/OrderEstimate';
import { estimateOrder } from '../pricing';
import { useIsDemoShop, useShopApi, useShopConfig, useShopMoney } from '../shop-context';
import { blocking, useCartItems } from '../use-cart-items';
import { useShopPageTitle } from '../use-page-title';

type Failure = { title: string; detail: string; fields?: string[] };
type Problem = { message: string; quantity: number };
const PAYMENT_COPY: Record<ShopPaymentPreference, (f: ShopFulfilment) => { title: string; detail: string }> = {
  upi: () => ({ title: 'UPI', detail: 'Pay with any UPI app after you place the order. The shop confirms your payment by hand.' }),
  cod: (f) => (f === 'delivery'
    ? { title: 'Cash on delivery', detail: 'Pay in cash when your order arrives.' }
    : { title: 'Cash', detail: 'Pay in cash when you collect your order.' }),
  pickup: () => ({ title: 'Pay at pickup', detail: 'Pay at the shop when you collect your order.' }),
};
const FIELD_ORDER = ['name', 'phone', 'email', 'fulfilment', 'line1', 'line2', 'city', 'pincode', 'payment'];

const DEFINITIVE_5XX = new Set(['SHOP_BUSY', 'BOT_CHECK_UNAVAILABLE']);
const REQUEST_TIMEOUT_MS = 25_000;
type Body = Omit<ShopOrderRequest, 'idempotencyKey'>;

/**
 * True when the shop may have created the order even though we got no usable answer: a dropped connection, a timeout,
 * an unreadable reply, a server error that is not one of the "nothing was written" codes, or a 4xx that did not come from
 * the shop's API (an edge or firewall page carries no server error code). Everything else is the shop's final answer.
 * On a replay, three more answers prove nothing, because the shop checks them before it looks for the earlier order:
 * SHOP_DISABLED (the shop has since closed) and DUPLICATE_IDEMPOTENCY_CONFLICT (an accepted order already exists under the key).
 */
function isAmbiguous(error: unknown, replay: boolean): boolean {
  if (!(error instanceof StorefrontApiError)) return true;
  if (error.code === 'NETWORK_UNAVAILABLE' || error.code === 'INVALID_RESPONSE') return true;
  if (error.code === 'DUPLICATE_IDEMPOTENCY_CONFLICT') return true;
  if (replay && error.code === 'SHOP_DISABLED') return true;
  if (error.code.startsWith('HTTP_')) return true;
  return error.status >= 500 && !DEFINITIVE_5XX.has(error.code);
}

const unsure = (contact: string, replay: boolean): Failure => ({
  title: replay ? 'We still cannot confirm your order' : 'We cannot confirm your order',
  detail: `The shop's answer does not tell us what happened to your order, so we do not know whether your order was placed. Please contact the shop with your name and phone number before placing it again.${contact ? ` ${contact}` : ''}`,
});

const UNKNOWN: Failure = {
  title: 'We could not confirm your order',
  detail: 'We lost contact with the shop, so we do not know whether your order was placed. Press Try again to send exactly the same order and find out, or check with the shop first.',
};

/** What the shopper sees for a final (definitive) answer from the shop. */
function describeFailure(error: unknown): Failure {
  if (error instanceof StorefrontApiError) {
    switch (error.code) {
      case 'RATE_LIMITED': return { title: 'Too many attempts', detail: 'Nothing was ordered. Please try again in a few minutes. Your cart is saved.' };
      case 'PAYMENT_UNAVAILABLE': return { title: 'That payment option is not available', detail: 'Nothing was ordered. Choose another way to pay and place the order again.', fields: ['payment'] };
      case 'FULFILMENT_UNAVAILABLE': return { title: 'Store pickup is not available', detail: 'Nothing was ordered. Choose delivery instead and place the order again.', fields: ['fulfilment'] };
      case 'SHOP_DISABLED': return { title: 'The shop is not open right now', detail: 'No order was placed. Please check back soon.' };
      case 'SHOP_BUSY': return { title: 'The shop is very busy', detail: 'No order was placed. Please try again in a moment.' };
      default: return { title: 'We could not place your order', detail: error.message };
    }
  }
  return { title: 'We could not place your order', detail: 'Please try again.' };
}

export function CheckoutPage() {
  const shopApi = useShopApi();
  const demo = useIsDemoShop();
  useShopPageTitle('Checkout');
  const config = useShopConfig();
  const money = useShopMoney();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lines = useCart((s) => s.lines);
  const clearCart = useCart((s) => s.clear);
  const { items, loading, failed, refetch } = useCartItems(lines);

  const [form, setForm] = useState<CheckoutForm>(() => ({ ...emptyForm(), payment: paymentOptions(config, 'delivery')[0] ?? '' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const [busy, setBusy] = useState(false);
  // An attempt whose outcome is unknown: its exact body and key are kept so "Try again" can replay it unchanged.
  const [locked, setLocked] = useState<{ key: string; body: Body } | null>(null);
  // Marker from storage (key and fingerprints only), so a reload still knows an earlier attempt may have gone through.
  const [pending, setPending] = useState<Pending | null>(() => readPending());
  const [confirm, setConfirm] = useState<'start-over' | 'new-order' | null>(null);
  // Focus moves to the error summary only right after a submit attempt, never while the shopper is typing.
  const [focusTick, setFocusTick] = useState(0);
  const [panelTick, setPanelTick] = useState(0);
  const [focusId, setFocusId] = useState<{ id: string; n: number } | null>(null);
  const placed = useRef(false);
  const summary = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);

  const options = useMemo(() => ({ currency: config.currency, pickupEnabled: config.pickupEnabled, codEnabled: config.codEnabled, upiEnabled: config.upiEnabled }), [config]);
  const payments = paymentOptions(options, form.fulfilment);
  const edited = () => setFailure((f) => (f && !locked ? null : f));
  const set = <K extends keyof CheckoutForm>(key: K, value: CheckoutForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key: keyof CheckoutForm) => (e: ChangeEvent<HTMLInputElement>) => {
    set(key, e.target.value);
    if (errors[key]) setErrors(({ [key]: _gone, ...rest }) => rest);
    edited();
  };
  const chooseFulfilment = (value: ShopFulfilment) => {
    setForm((f) => {
      const allowed = paymentOptions(options, value);
      return { ...f, fulfilment: value, payment: f.payment && allowed.includes(f.payment) ? f.payment : (allowed[0] ?? '') };
    });
    edited();
  };

  // A problem belongs to the quantity the server refused: once the line is changed or removed it no longer applies.
  useEffect(() => {
    setProblems((prev) => {
      const next = Object.fromEntries(Object.entries(prev).filter(([id, p]) => lines.some((l) => l.variantId === id && l.quantity === p.quantity)));
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [lines]);
  useEffect(() => { if (focusTick > 0) summary.current?.focus(); }, [focusTick]);
  // A confirmation panel can appear far from the button that asked for it (the action bar is fixed on phones): bring it into view and announce it.
  useEffect(() => {
    if (panelTick === 0) return;
    const el = panel.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  }, [panelTick]);
  useEffect(() => { if (focusId) document.getElementById(focusId.id)?.focus(); }, [focusId]);
  // Every request to show a panel counts, even when it is already open, so pressing the button again always brings it back.
  const showPanel = (kind: 'start-over' | 'new-order') => { setConfirm(kind); setPanelTick((t) => t + 1); };
  const dismiss = (returnTo: string) => { setConfirm(null); setFocusId({ id: returnTo, n: Date.now() }); };

  const bad = blocking(items);
  const flagged = items.filter((i) => problems[i.line.variantId]);
  const estimate = estimateOrder(
    items.flatMap((i) => (i.variant && i.state === 'ok' ? [{ priceMinor: i.variant.priceMinor, quantity: i.line.quantity, taxMode: i.variant.taxMode, taxRateBps: i.variant.taxRateBps }] : [])),
    config, form.fulfilment,
  );

  if (!lines.length && !placed.current) {
    return (
      <section className="shop-page" aria-labelledby="co-h">
        <h1 id="co-h">Checkout</h1>
        <div className="shop-state">
          <p><strong>Your cart is empty.</strong></p>
          <p className="shop-muted">Add something to your cart before checking out.</p>
          <Link to="/products" className="shop-btn">Browse products</Link>
        </div>
      </section>
    );
  }
  if (!payments.length && !paymentOptions(options, 'pickup').length) {
    return (
      <section className="shop-page" aria-labelledby="co-h">
        <h1 id="co-h">Checkout</h1>
        <div className="shop-state"><p><strong>This shop is not taking online orders right now.</strong></p><p className="shop-muted">{config.contactText || 'Please contact the shop.'}</p></div>
      </section>
    );
  }

  // Clears only this attempt's marker and key: a late answer for an earlier attempt must not erase a newer one's.
  const resolve = (key: string) => { clearPending(key); forgetKey(key); setPending((p) => (p && p.key !== key ? p : null)); setLocked((l) => (l && l.key !== key ? l : null)); };

  /** Sends one attempt. `replay` is true when re-sending an earlier attempt whose outcome was unknown. */
  const send = async (body: Body, key: string, replay: boolean) => {
    setFailure(null); setProblems({}); setBusy(true);
    // Written before the request leaves, so a reload or navigation while it is in flight still knows it may have gone through.
    markPending({ key, fp: fingerprint(JSON.stringify(body)) });
    try {
      const result = await shopApi.placeOrder({ ...body, idempotencyKey: key }, typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined);
      placed.current = true;
      rememberPlaced(result);
      resolve(key);
      clearCart();
      void navigate({ pathname: `/order/${encodeURIComponent(result.code)}`, hash: result.statusToken }, { replace: true });
      return;
    } catch (error) {
      if (isAmbiguous(error, replay)) {
        setPending(readPending());
        setLocked({ key, body });
        // A 5xx page with no API code keeps the "try exactly the same order" guidance; only answers that say nothing about the order send the shopper to the shop.
        const nothingKnown = error instanceof StorefrontApiError && (error.code === 'SHOP_DISABLED' || error.code === 'DUPLICATE_IDEMPOTENCY_CONFLICT' || (error.code.startsWith('HTTP_') && error.status < 500));
        setFailure(nothingKnown ? unsure(config.contactText, replay) : UNKNOWN);
      } else {
        resolve(key); // the shop gave a final answer: this attempt, and any earlier unknown one, did not create an order
        const prefix = replay ? 'Your earlier attempt did not go through. ' : '';
        if (error instanceof StorefrontApiError && (error.code === 'STOCK_CONFLICT' || error.code === 'ITEM_UNAVAILABLE')) {
          const ids = Array.isArray(error.details) ? error.details.filter((d): d is string => typeof d === 'string') : [];
          const stock = error.code === 'STOCK_CONFLICT';
          setProblems(Object.fromEntries((ids.length ? ids : lines.map((l) => l.variantId)).map((id) => [id, {
            quantity: lines.find((l) => l.variantId === id)?.quantity ?? 0,
            message: stock ? 'There is not enough stock left for this quantity. Lower it or remove the item.' : 'This item is no longer available. Remove it to continue.',
          }])));
          setFailure({ title: stock ? 'Some items are low on stock' : 'Some items are no longer available', detail: `${prefix}Nothing was ordered. Adjust the highlighted items below, then place the order again.` });
          void queryClient.invalidateQueries({ queryKey: ['shop', 'product'] });
        } else {
          const f = describeFailure(error);
          if (error instanceof StorefrontApiError && ['PAYMENT_UNAVAILABLE', 'FULFILMENT_UNAVAILABLE'].includes(error.code)) {
            void queryClient.invalidateQueries({ queryKey: ['shop', 'config'] });
            setErrors({ [f.fields?.[0] ?? 'payment']: f.title });
          }
          setFailure({ ...f, detail: prefix + f.detail });
        }
      }
      setFocusTick((t) => t + 1);
    } finally {
      setBusy(false);
    }
  };

  /** A fresh attempt from the form. `force` is the shopper's explicit OK to start a new order despite an earlier unknown one. */
  const attempt = (force: boolean) => {
    setFailure(null);
    setConfirm(null);
    const found = validateCheckout(form, options);
    setErrors(found);
    if (Object.keys(found).length) { setFocusTick((t) => t + 1); return; }
    if (bad.length || loading || failed) { setFailure({ title: 'Check your cart first', detail: 'Some items could not be checked or can no longer be ordered.' }); setFocusTick((t) => t + 1); return; }
    const { idempotencyKey: _unused, ...body } = buildOrderRequest(form, lines, '00000000-0000-4000-8000-000000000000');
    const fp = fingerprint(JSON.stringify(body));
    let key: string;
    if (pending && pending.fp === fp) key = pending.key; // exactly the earlier request: replaying it is safe
    else if (pending) {
      if (!force) { showPanel('new-order'); return; }
      resolve(pending.key);
      key = keyFor(body);
    } else key = keyFor(body);
    void send(body, key, !!pending && pending.fp === fp);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (locked) { setConfirm(null); void send(locked.body, locked.key, true); return; }
    attempt(false);
  };

  const fieldErrors = FIELD_ORDER.filter((k) => errors[k]);
  const ariaBusy = loading || undefined;
  return (
    <section className="shop-page shop-checkout shop-has-bar" aria-labelledby="co-h">
      <div className="shop-list-head"><h1 id="co-h">Checkout</h1><Link to="/cart" className="shop-link">Back to cart</Link></div>

      <div ref={summary} tabIndex={-1} className="shop-alert-wrap" role="alert" aria-atomic="true">
        {failure && (
          <div className="shop-banner is-bad"><div><p><strong>{failure.title}.</strong></p><p>{failure.detail}</p></div></div>
        )}
        {!failure && fieldErrors.length > 0 && (
          <div className="shop-banner is-bad">
            <div>
              <p><strong>Please fix {fieldErrors.length === 1 ? 'one thing' : `${fieldErrors.length} things`} to continue.</strong></p>
              <ul>{fieldErrors.map((k) => <li key={k}><a href={`#co-${k}`} onClick={(e) => { e.preventDefault(); const el = document.getElementById(`co-${k}`); (el?.querySelector<HTMLElement>('input') ?? el)?.focus(); }}>{errors[k]}</a></li>)}</ul>
            </div>
          </div>
        )}
      </div>

      {locked && (
        <div className="shop-banner">
          <p>Your details are locked to the earlier attempt so it can be repeated exactly.</p>
          <button type="button" id="co-start-over" className="shop-btn shop-btn-ghost" onClick={() => showPanel('start-over')} disabled={busy}>Start over</button>
        </div>
      )}
      {!locked && pending && (
        <div className="shop-banner" role="status">
          <p>A previous attempt may have gone through. Check with the shop, or enter exactly the same details to try that attempt again.{config.contactText ? ' Contact details are at the bottom of the page.' : ''}</p>
        </div>
      )}
      {confirm === 'start-over' && (
        <section ref={panel} tabIndex={-1} className="shop-banner is-bad shop-confirm" aria-labelledby="co-confirm-h" aria-describedby="co-confirm-d" onKeyDown={(e) => { if (e.key === 'Escape') dismiss('co-start-over'); }}>
          <div>
            <h2 id="co-confirm-h">Start over?</h2>
            <p id="co-confirm-d">An earlier attempt may have gone through, so starting over could create a second order. Check with the shop first if you are not sure.</p>
          </div>
          <div className="shop-banner-actions">
            <button type="button" className="shop-btn" onClick={() => { if (locked) resolve(locked.key); setFailure(null); dismiss('co-name'); }}>Yes, start over</button>
            <button type="button" className="shop-btn shop-btn-ghost" onClick={() => dismiss('co-start-over')}>Cancel</button>
          </div>
        </section>
      )}
      {confirm === 'new-order' && (
        <section ref={panel} tabIndex={-1} className="shop-banner is-bad shop-confirm" aria-labelledby="co-confirm-h" aria-describedby="co-confirm-d" onKeyDown={(e) => { if (e.key === 'Escape') dismiss('co-submit'); }}>
          <div>
            <h2 id="co-confirm-h">Place a new order?</h2>
            <p id="co-confirm-d">These details are different from the earlier attempt, which may have gone through. Placing this order could create a second one. Check with the shop first if you are not sure.</p>
          </div>
          <div className="shop-banner-actions">
            <button type="button" className="shop-btn" onClick={() => { setConfirm(null); attempt(true); }}>Yes, place a new order</button>
            <button type="button" className="shop-btn shop-btn-ghost" onClick={() => dismiss('co-submit')}>Cancel</button>
          </div>
        </section>
      )}

      {flagged.length > 0 && (
        <section className="shop-review" aria-labelledby="co-review-h">
          <h2 id="co-review-h">Items to review</h2>
          <ul className="shop-lines">{flagged.map((i) => <CartLineRow key={i.line.variantId} item={i} problem={problems[i.line.variantId]?.message} compact />)}</ul>
        </section>
      )}
      {flagged.length === 0 && !loading && (failed || bad.length > 0) && (
        <div className="shop-banner is-bad" role="alert">
          <p>{failed ? 'We could not check the latest prices and stock.' : 'Some items in your cart can no longer be ordered.'}</p>
          {failed ? <button type="button" className="shop-btn shop-btn-ghost" onClick={refetch}>Try again</button> : <Link to="/cart" className="shop-btn shop-btn-ghost">Review cart</Link>}
        </div>
      )}

      <div className="shop-checkout-grid">
        <form id="checkout-form" className="shop-form" onSubmit={submit} noValidate aria-busy={busy || undefined}>
          <fieldset className="shop-lock" disabled={!!locked}>
          <fieldset className="shop-fieldset shop-card-section">
            <legend>Contact</legend>
            <Field id="co-name" label="Full name" name="name" autoComplete="name" value={form.name} onChange={text('name')} error={errors.name} maxLength={80} />
            <Field id="co-phone" label="Phone number" name="phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={text('phone')} error={errors.phone}
              hint="So the shop can reach you about your order." maxLength={20} />
            <Field id="co-email" label="Email" name="email" type="email" inputMode="email" autoComplete="email" value={form.email} onChange={text('email')} error={errors.email}
              optional hint="For an order confirmation. Leave it empty if you prefer." maxLength={120} />
          </fieldset>

          <div className="shop-card-section">
            {config.pickupEnabled ? (
              <ChoiceGroup id="co-fulfilment" legend="How would you like to get it?" name="fulfilment" value={form.fulfilment} onChange={chooseFulfilment} error={errors.fulfilment}
                choices={[
                  { value: 'delivery', title: 'Delivery', detail: config.deliveryFeeMinor > 0 ? `${money(config.deliveryFeeMinor)}${config.freeDeliveryOverMinor !== null ? `, free over ${money(config.freeDeliveryOverMinor)}` : ''}` : 'Free' },
                  { value: 'pickup', title: 'Store pickup', detail: 'Collect it from the shop. Free.' },
                ]} />
            ) : (
              <fieldset className="shop-fieldset" id="co-fulfilment"><legend>Delivery</legend><p className="shop-muted">Your order is delivered to the address below.</p></fieldset>
            )}
          </div>

          {form.fulfilment === 'delivery' && (
            <fieldset className="shop-fieldset shop-card-section">
              <legend>Delivery address</legend>
              <Field id="co-line1" label="Address line 1" name="line1" autoComplete="address-line1" value={form.line1} onChange={text('line1')} error={errors.line1} maxLength={120} />
              <Field id="co-line2" label="Address line 2" name="line2" autoComplete="address-line2" value={form.line2} onChange={text('line2')} error={errors.line2} optional maxLength={120} />
              <div className="shop-field-row">
                <Field id="co-city" label="City or town" name="city" autoComplete="address-level2" value={form.city} onChange={text('city')} error={errors.city} maxLength={80} />
                <Field id="co-state" label="State" name="state" autoComplete="address-level1" value={form.state} onChange={text('state')} optional maxLength={80} />
              </div>
              <Field id="co-pincode" label={config.currency === 'INR' ? 'Pincode' : 'Postal code'} name="pincode" autoComplete="postal-code"
                inputMode={config.currency === 'INR' ? 'numeric' : 'text'} value={form.pincode} onChange={text('pincode')} error={errors.pincode} maxLength={12}
                className="shop-field-narrow" />
            </fieldset>
          )}

          <div className="shop-card-section">
            <ChoiceGroup id="co-payment" legend="How will you pay?" name="payment" value={form.payment} error={errors.payment}
              onChange={(v) => { set('payment', v); if (errors.payment) setErrors(({ payment: _p, ...rest }) => rest); edited(); }}
              choices={payments.map((p) => ({ value: p, ...PAYMENT_COPY[p](form.fulfilment), ...(demo ? { detail: 'Demo choice only. Nothing is paid.' } : {}) }))} />
            <p className="shop-muted shop-fine">{demo ? 'Demo only: no payment is needed and nothing is ordered.' : 'No payment is taken on this page. The shop confirms your payment by hand.'}</p>
          </div>

          {/* Honeypot: invisible and unreachable for people; bots that fill every field give themselves away. */}
          <div className="shop-hp" aria-hidden="true">
            <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => set('website', e.target.value)} /></label>
          </div>
          </fieldset>
        </form>

        <aside className="shop-summary" aria-label="Order summary" aria-busy={ariaBusy}>
          <h2>Your order</h2>
          {demo && <p className="shop-demo-tag"><strong>DEMO ORDER</strong> Nothing will be ordered. Use made-up details: they are kept only in this browser, for 24 hours.</p>}
          <ul className="shop-mini-lines">
            {items.map((i) => (
              <li key={i.line.variantId}>
                <span>{i.product?.name ?? 'Item'}{(i.product?.variants.length ?? 0) > 1 && i.variant ? ` · ${i.variant.name}` : ''} <span className="shop-muted">× {i.line.quantity}</span></span>
              </li>
            ))}
          </ul>
          <OrderEstimateBox estimate={estimate} delivery={form.fulfilment} />
          <div className="shop-summary-actions">
            <p className="shop-sticky-total" aria-hidden="true"><span>Est. total</span><strong>{money(estimate.totalMinor)}</strong></p>
            <button type="submit" id="co-submit" form="checkout-form" className="shop-btn shop-btn-block" disabled={busy}>{busy ? 'Placing your order…' : locked ? 'Try again' : demo ? 'Place demo order' : 'Place order'}</button>
          </div>
        </aside>
      </div>
    </section>
  );
}

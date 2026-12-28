import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Banner, Button, Dialog, Field, Input, Textarea, useToast } from '@storefront/ui';
import { shopAdminApi } from '../../api/shop-admin';
import { StorefrontApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { formatMoney } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import type { AdminShopOrderDetail, ConfirmPaymentMethod } from './shop-admin-types';

type Props = { order: AdminShopOrderDetail; open: boolean; onClose: () => void; onDone: (o: AdminShopOrderDetail) => void; onStale: () => void };
const METHODS: { id: ConfirmPaymentMethod; label: string; hint: string }[] = [
  { id: 'manual_upi', label: 'UPI', hint: 'The money arrived in your UPI account.' },
  { id: 'cash', label: 'Cash', hint: 'You were handed the cash (for example on delivery or at pickup).' },
];

/** The sale's id when the server says the order is already paid: ALREADY_PAID carries it in details. */
/** A lost response or a 5xx: the server may or may not have committed, so this is neither success nor a definite failure. */
const outcomeUnknown = (e: unknown): boolean => e instanceof StorefrontApiError && (e.status === 0 || e.status >= 500);

const existingSaleId = (e: StorefrontApiError): string | null => (Array.isArray(e.details) && typeof e.details[0] === 'string' ? e.details[0] : null);

export function ConfirmPaymentDialog({ order, open, onClose, onDone, onStale }: Props) {
  const { locale } = useMoney();
  const fmt = (n: number) => formatMoney(n, order.currency, locale);
  const toast = useToast();
  const [method, setMethod] = useState<ConfirmPaymentMethod | null>(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [already, setAlready] = useState<{ saleId: string | null } | null>(null);
  // A synchronous latch: two clicks in the same tick must not both reach the server.
  const inFlight = useRef(false);
  // One key per distinct request. A retry of the same method and reference reuses it, so the server answers with the same sale.
  const attempt = useRef<{ sig: string; key: string } | null>(null);
  useEffect(() => { if (open) { setMethod(null); setReference(''); setError(null); setAlready(null); setBusy(false); inFlight.current = false; attempt.current = null; } }, [open]);

  const submit = async () => {
    if (!method || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    const ref = reference.trim();
    const sig = `${method}|${ref}`;
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() };
    try {
      const updated = await shopAdminApi.confirmPayment(order.id, { idempotencyKey: attempt.current.key, method, ...(ref ? { reference: ref } : {}) });
      toast.show('Payment confirmed');
      onDone(updated);
    } catch (e) {
      if (e instanceof StorefrontApiError && e.code === 'ALREADY_PAID') { setAlready({ saleId: existingSaleId(e) }); onStale(); }
      else {
        if (outcomeUnknown(e)) {
          // Keep the idempotency key (attempt ref) so a retry replays the same sale, and refresh to see what the server did.
          setError({ title: 'Payment result unknown', message: 'We could not tell whether the payment was recorded. The order is being refreshed. It is safe to try again: the same request will not be recorded twice.' });
          onStale();
        } else {
          if (e instanceof StorefrontApiError && e.code === 'ORDER_CANCELLED') onStale();
          setError({ title: 'Payment was not confirmed', message: describeError(e).message });
        }
      }
    } finally { inFlight.current = false; setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} dismissible={!busy} title="Confirm payment"
      description={`Order ${order.code} · ${fmt(order.totalMinor)}. Only confirm once the money has actually reached you.`}
      footer={already ? <Button onClick={onClose}>Close</Button> : <><Button variant="secondary" onClick={onClose} disabled={busy}>Not yet</Button><Button loading={busy} disabled={!method} onClick={() => void submit()}>Confirm payment</Button></>}>
      <div className="stack">
        {already ? (
          <Banner tone="warn" title="This order was already marked as paid">
            Nothing was recorded again.{' '}
            {already.saleId ? <Link className="link" to={`/orders/${already.saleId}`}>View the existing sale</Link> : 'Refresh the order to see the sale.'}
          </Banner>
        ) : (
          <>
            {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
            <fieldset className="shop-methods">
              <legend className="sf-label">Payment method</legend>
              {METHODS.map((m) => (
                <label key={m.id} className="shop-method" data-checked={method === m.id}>
                  <input type="radio" name="payment-method" value={m.id} checked={method === m.id} disabled={busy} onChange={() => setMethod(m.id)} />
                  <span><span className="cell-strong">{m.label}</span><span className="cell-sub">{m.hint}</span></span>
                </label>
              ))}
            </fieldset>
            {method === 'cash' ? <Banner tone="info" title="Cash is kept outside register shifts">Cash confirmed for an online order is not part of any drawer's expected cash. Count it separately.</Banner> : null}
            <Field label="Reference (optional)" hint="For example a UPI transaction id. Up to 80 characters."><Input value={reference} maxLength={80} disabled={busy} onChange={(e) => setReference(e.target.value)} /></Field>
            <p className="sf-hint">This turns the order into a normal sale, so it shows in your reports and can be refunded from Sales &amp; orders.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function CancelOrderDialog({ order, open, onClose, onDone, onStale }: Props) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  const [paidMeanwhile, setPaidMeanwhile] = useState(false);
  const inFlight = useRef(false);
  useEffect(() => { if (open) { setReason(''); setError(null); setPaidMeanwhile(false); setBusy(false); inFlight.current = false; } }, [open]);
  const trimmed = reason.trim();
  const submit = async () => {
    if (!trimmed || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(null);
    try { onDone(await shopAdminApi.cancel(order.id, trimmed)); }
    catch (e) {
      if (e instanceof StorefrontApiError && e.code === 'ALREADY_PAID') { setPaidMeanwhile(true); onStale(); }
      else if (outcomeUnknown(e)) { setError({ title: 'Cancel result unknown', message: 'We could not tell whether the order was cancelled. It is being refreshed. It is safe to try again: cancelling twice releases stock only once.' }); onStale(); }
      else setError({ title: 'The order was not cancelled', message: describeError(e).message });
    } finally { inFlight.current = false; setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} dismissible={!busy} title="Cancel this order"
      description={`Order ${order.code}. The stock held for it goes back on the shelf straight away. This cannot be undone.`}
      footer={paidMeanwhile ? <Button onClick={onClose}>Close</Button> : <><Button variant="secondary" onClick={onClose} disabled={busy}>Keep order</Button><Button variant="danger" loading={busy} disabled={!trimmed} onClick={() => void submit()}>Cancel order</Button></>}>
      <div className="stack">
        {paidMeanwhile ? (
          <Banner tone="warn" title="Payment was confirmed in the meantime">This order can no longer be cancelled. To refund it, use the returns flow on its sale in Sales &amp; orders.</Banner>
        ) : (
          <>
            {order.status === 'completed' ? <Banner tone="warn">This order is marked completed. Cancelling puts its items back in stock; only do that if the goods were not handed over.</Banner> : null}
            {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
            <Field label="Reason" required hint="Kept in the audit log. Up to 500 characters."><Textarea value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 88 }} data-autofocus /></Field>
          </>
        )}
      </div>
    </Dialog>
  );
}

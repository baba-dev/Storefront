import { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, QrCode, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Checkbox, Dialog, NumericKeypad, StatusBadge } from '@storefront/ui';
import type { CheckoutBody, Receipt, TenderMethod } from '../../api';
import { effectiveLineDiscounts, estimateTotals, cartItemCount, type CartState } from '../../state/cart';
import { retryPendingSale, submitCheckout, type SaleSummary } from '../../state/sales-queue';
import { offlineDB, type Scope } from '../../lib/offline-db';
import { isOnline, useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { minorDigits, roundCash } from '../../lib/money';
import { tenderLabel } from '../../lib/receipt-text';
import { newId } from '../../lib/format';
import type { FriendlyError } from '../../lib/errors';
import { ReceiptActions } from './Receipt';

type Phase = 'entry' | 'submitting' | 'receipt' | 'unconfirmed' | 'provisional' | 'conflict';
const METHODS: { id: TenderMethod; label: string; icon: typeof Banknote; note: string }[] = [
  { id: 'cash', label: 'Cash', icon: Banknote, note: 'Cash received by the cashier' },
  { id: 'external_card', label: 'Card', icon: CreditCard, note: 'Charged on a separate card terminal' },
  { id: 'manual_upi', label: 'UPI', icon: QrCode, note: 'Customer paid by UPI; confirmed by you' },
];
// Offline provisional payments are a separately approved pilot capability.
// Shipping recovery code must never enable taking real cash while disconnected.
export const provisionalEnabledFor = (mode: 'live' | 'demo') => mode === 'demo' ||
  (mode === 'live' && import.meta.env.VITE_PROVISIONAL_QUEUE === 'true');

/** Suggest "round up" cash amounts in minor units. */
export function cashSuggestions(totalMinor: number, currency: string, locale: string): number[] {
  const unit = 10 ** minorDigits(currency, locale);
  const steps = [10, 50, 100, 500, 1000, 2000].map((s) => s * unit);
  const out = new Set<number>();
  for (const s of steps) { const up = Math.ceil(totalMinor / s) * s; if (up > totalMinor) out.add(up); }
  return [...out].slice(0, 4);
}

export function PayDialog({ open, onClose, cart, scope, sessionId, onFinished, onSessionClosed, onStockConflict }: {
  open: boolean; onClose: () => void; cart: CartState; scope: Required<Scope>; sessionId: string;
  onFinished: () => void; onSessionClosed: () => void; onStockConflict: (details: unknown) => void;
}) {
  const { api, mode, accountId, organizationId, offlineSession } = useSession();
  const browserOnline=useConnectivity(s=>s.browserOnline);
  const serviceOnline=useConnectivity(s=>s.browserOnline&&s.serviceReachable);
  // Demo is local: it should not require an external Worker health check.
  const online=mode==='demo'?browserOnline:serviceOnline;
  const { fmt, currency, locale } = useMoney();
  const qc = useQueryClient();
  const estimate = useMemo(() => estimateTotals(cart), [cart]);
  const [method, setMethod] = useState<TenderMethod>('cash');
  const [tenderMinor, setTenderMinor] = useState(0);
  const [digits, setDigits] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [provisionalAck, setProvisionalAck] = useState(false);
  const [phase, setPhase] = useState<Phase>('entry');
  const [key, setKey] = useState(newId);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const unit = 10 ** minorDigits(currency, locale);

  useEffect(() => { if (open) { setPhase('entry'); setMethod('cash'); setTenderMinor(estimate.totalMinor); setDigits(''); setConfirmed(false); setProvisionalAck(false); setError(null); setReceipt(null); setKey(newId()); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = estimate.totalMinor;
  const tender = method === 'cash' ? tenderMinor : total;
  const change = method === 'cash' ? Math.max(0, tenderMinor - total) : 0;
  const canCharge = cart.lines.length > 0 && (!online ? (provisionalEnabledFor(mode) && method === 'cash' && provisionalAck && tenderMinor >= total) : (method === 'cash' ? tenderMinor >= total : confirmed));
  const busy = phase === 'submitting';

  const finish = () => { onFinished(); onClose(); };

  const charge = async () => {
    if(!canCharge)return;
    setPhase('submitting'); setError(null);
    const discounts = effectiveLineDiscounts(cart);
    const body: CheckoutBody = {
      registerSessionId: sessionId, idempotencyKey: key,
      lines: cart.lines.map((l, i) => ({ variantId: l.variantId, quantity: l.quantity, ...(discounts[i] ? { discountMinor: discounts[i] } : {}) })),
      tender: { method, amountMinor: tender, ...(method !== 'cash' ? {attestedByCashier:confirmed} : {}) }, ...(cart.customer ? { customerId: cart.customer.id } : {}),
    };
    const summary: SaleSummary = { estimatedTotalMinor: total, currency, itemCount: cartItemCount(cart.lines), lines: cart.lines.map((l) => ({ name: l.name, quantity: l.quantity })), method, createdLabel: new Date().toISOString() };
    const res = await submitCheckout({ api, scope, body, summary, online:mode==='demo'?browserOnline:isOnline(), provisionalEnabled: provisionalEnabledFor(mode) && provisionalAck });
    if (res.kind === 'confirmed') {
      setReceipt(res.receipt); setPhase('receipt');
      void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['orders'] }); void qc.invalidateQueries({ queryKey: ['report'] });
    } else if (res.kind === 'unconfirmed') { setPendingKey(res.pendingKey); setError(res.error); setPhase('unconfirmed'); }
    else if (res.kind === 'provisional') { setPendingKey(res.pendingKey); setPhase('provisional'); }
    else {
      setError(res.error);
      if(res.pendingKey){
        // Server rejected a persisted cash attempt: its payment liability must
        // be manager-reviewed before another checkout, not silently recharged.
        setPendingKey(res.pendingKey);setPhase('conflict');
      }else{
        // No request was sent (storage unavailable or prohibited offline tender).
        setPhase('entry');
      }
      if (res.error.code === 'SESSION_CLOSED') onSessionClosed();
      if (res.error.code === 'STOCK_CONFLICT') onStockConflict(res.error.details);
    }
  };

  const retry = async () => {
    if (!pendingKey) return;
    const rec = await offlineDB.pendingSales.get(pendingKey);
    if (!rec) { setPhase('entry'); return; }
    setPhase('submitting');
    if(!(mode==='demo'?browserOnline:isOnline())||offlineSession){
      setPhase('unconfirmed');return;
    }
    if(mode==='live'){
      const current=await api.me().catch(()=>null);
      if(!current||current.user.id!==accountId||current.organization?.id!==organizationId){
        setPhase('unconfirmed');return;
      }
    }else if(mode!=='demo'||accountId!=='demo'){
      setPhase('unconfirmed');return;
    }
    const res = await retryPendingSale(api, rec, scope, true);
    if (res.outcome === 'confirmed') { setReceipt(res.receipt); setPhase('receipt'); void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['orders'] }); }
    else if(res.outcome==='busy'){setPhase('unconfirmed');}
    else { setError(res.error); setPhase(res.outcome === 'conflict' ? 'conflict' : 'unconfirmed'); }
  };

  const title = phase === 'receipt' ? 'Payment recorded' : phase === 'unconfirmed' ? 'Payment not confirmed' : phase === 'provisional' ? 'Saved on this device only' : phase === 'conflict' ? 'Manager review required' : 'Take payment';
  const mismatch = receipt && receipt.order.totalMinor !== total;

  return (
    <Dialog open={open} onClose={phase === 'receipt' ? finish : onClose} title={title} dismissible={!busy && phase !== 'unconfirmed'} wide={phase === 'receipt'}
      footer={phase === 'entry' || phase === 'submitting' ? (
        <><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button size="lg" loading={busy} disabled={!canCharge} onClick={charge} data-testid="charge">{busy ? 'Waiting for server…' : `Charge ${fmt(total)}`}</Button></>
      ) : phase === 'receipt' ? <Button size="lg" onClick={finish} data-autofocus>New sale</Button>
      : phase === 'provisional' ? <Button size="lg" onClick={finish} data-autofocus>Start next sale</Button>
      : phase === 'conflict' ? <Button size="lg" onClick={finish}>Leave in manager review queue</Button>
      : <><Button variant="secondary" onClick={() => { onFinished(); onClose(); }}>Keep as unsynced &amp; continue</Button>
        <Button icon={<RefreshCw size={16} aria-hidden />} disabled={!online||offlineSession} onClick={retry}>Retry safely</Button></>}>
      {(phase === 'entry' || phase === 'submitting') && (
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <div className="pay-amount"><span className="muted">Amount due <small>(estimate — the server confirms the final total)</small></span><strong data-testid="amount-due">{fmt(total)}</strong></div>
          {!online ? <Banner tone="warn" title="Offline · transactions are not confirmed">
            {provisionalEnabledFor(mode)
              ? 'Cash may be accepted provisionally after you acknowledge the risk. Stock is not reserved, and the last known shift may have closed. Card and UPI cannot be accepted offline.'
              : 'Offline checkout is disabled for this merchant. Reconnect before accepting payment. No final receipt or stock reservation is possible while disconnected.'}
          </Banner> : null}
          <div role="radiogroup" aria-label="Payment method" className="method-tabs">
            {METHODS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={method === m.id} className="method" onClick={() => setMethod(m.id)} disabled={busy||(!online&&m.id!=='cash')}><m.icon size={22} aria-hidden />{m.label}</button>
            ))}
          </div>
          {method === 'cash' ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row-between"><span>Cash received</span><strong className="mono" data-testid="tendered">{fmt(tenderMinor)}</strong></div>
              <div className="quick-cash">
                <Button size="sm" variant="secondary" onClick={() => { setTenderMinor(roundCash(total, 0)); setDigits(''); }}>Exact</Button>
                {cashSuggestions(total, currency, locale).map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => { setTenderMinor(s); setDigits(''); }}>{fmt(s)}</Button>)}
              </div>
              <NumericKeypad value={digits} onChange={(d) => { setDigits(d); setTenderMinor(d ? Number(d) * unit : 0); }} />
              <div className="row-between"><span className="muted">Change due</span><strong className="mono" data-testid="change">{fmt(change)}</strong></div>
              {tenderMinor < total ? <span className="sf-error-text">Cash received is less than the amount due.</span> : null}
              {!online&&provisionalEnabledFor(mode)?<Checkbox checked={provisionalAck} onChange={e=>setProvisionalAck(e.target.checked)}
               label="I have received this cash and understand this is NOT a completed sale, stock reservation or final receipt. It may need refund/review after reconnection."/>:null}
            </div>
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <Banner tone="warn" title="Manual confirmation.">Storefront does not verify {method === 'external_card' ? 'card' : 'UPI'} payments. Only continue once the payment has been confirmed on {method === 'external_card' ? 'your card terminal' : 'your UPI app'}.</Banner>
              <Checkbox checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} label={`I confirm ${fmt(total)} was received by ${tenderLabel[method].toLowerCase()}`} data-autofocus />
            </div>
          )}
        </div>
      )}
      {phase === 'receipt' && receipt ? (
        <div className="stack">
          <div className="change-due" role="status"><CheckCircle2 size={26} aria-hidden /><div>Confirmed by the server · {receipt.order.number}</div>
            {receipt.order.payments[0]?.changeMinor ? <><div style={{ marginTop: 6 }}>Change due</div><strong data-testid="change-due">{fmt(receipt.order.payments[0].changeMinor)}</strong></> : <strong>{fmt(receipt.order.totalMinor)}</strong>}
          </div>
          {mismatch ? <Banner tone="warn" title="Totals updated by the server.">The estimate was {fmt(total)} but the final total is {fmt(receipt.order.totalMinor)} (prices or tax changed). The receipt below is correct.</Banner> : null}
          <ReceiptActions receipt={receipt} />
        </div>
      ) : null}
      {phase === 'unconfirmed' ? (
        <div className="stack">
          <Banner tone="danger" title="We could not confirm this payment.">{error?.message} The sale was <strong>not</strong> marked as paid. It is saved on this device. Retrying uses the same reference ({key.slice(0, 8)}), so the customer cannot be charged twice in Storefront.</Banner>
          <StatusBadge tone="warn">Outcome unknown</StatusBadge>
        </div>
      ) : null}
      {phase === 'conflict' ? <Banner tone="danger" title="Server rejected this saved sale">
        {error?.message} The original request and payment reference are retained for manager review. Do not charge again or issue a final receipt until the cash and stock discrepancy is settled.
      </Banner> : null}
      {phase === 'provisional' ? (
        <div className="stack">
          <Banner tone="warn" title="Provisional cash sale — not recorded by the server.">You are offline. This cash sale is saved on this device and will be sent when the connection returns. Stock is not reserved and it may be rejected if items sold out or the shift closed. Give the customer a handwritten note, not a final receipt.</Banner>
          <div className="pay-amount"><span className="muted">Cash to take</span><strong>{fmt(total)}</strong><span className="muted">Change due {fmt(change)}</span></div>
          <StatusBadge tone="warn">Reference {key.slice(0, 8)} · Pending</StatusBadge>
        </div>
      ) : null}
    </Dialog>
  );
}

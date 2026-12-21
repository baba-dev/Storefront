import { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Plus, QrCode, RefreshCw, ShieldCheck, Split, Trash2 } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Checkbox, Dialog, Field, IconButton, Input, NumericKeypad, Select, StatusBadge, useToast } from '@storefront/ui';
import { useWallet } from '../merchant/Wallet';
import { calculateCustomerRewards, roundCashMinor } from '@storefront/domain';
import type { CheckoutBody, CheckoutTenderLine, Receipt, TenderMethod } from '../../api';
import { effectiveLineDiscounts, estimateTotals, cartItemCount, type CartState } from '../../state/cart';
import { retryPendingSale, submitCheckout, type SaleSummary } from '../../state/sales-queue';
import { offlineDB, type Scope } from '../../lib/offline-db';
import { isOnline, useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { minorDigits, parseMajor, roundCash } from '../../lib/money';
import { tenderLabel } from '../../lib/receipt-text';
import { newId } from '../../lib/format';
import type { FriendlyError } from '../../lib/errors';
import { usePrefs } from '../../state/prefs';
import { kickCashDrawerHardware, printEscPosReceipt } from '../../lib/printer';
import { ReceiptActions } from './Receipt';
import { ManagerOverrideDialog } from './ManagerOverrideDialog';
import { fetchCheckoutQuote } from '../../api/live';
import type { CheckoutQuoteRequest } from '@storefront/contracts';
import { describeError } from '../../lib/errors';

type Phase = 'entry' | 'submitting' | 'receipt' | 'unconfirmed' | 'provisional' | 'conflict';
const METHODS: { id: TenderMethod; label: string; icon: typeof Banknote; note: string }[] = [
  { id: 'cash', label: 'Cash', icon: Banknote, note: 'Cash received by the cashier' },
  { id: 'external_card', label: 'Card', icon: CreditCard, note: 'Charged on a separate card terminal' },
  { id: 'manual_upi', label: 'UPI', icon: QrCode, note: 'Customer paid by UPI; confirmed by you' },
];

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

type SplitDraft = { id: string; method: TenderMethod; amountText: string; reference: string };

export function PayDialog({ open, onClose, cart, scope, sessionId, onFinished, onSessionClosed, onStockConflict, onConfirmed }: {
  open: boolean; onClose: () => void; cart: CartState; scope: Required<Scope>; sessionId: string;
  onConfirmed?: (receipt:Receipt)=>void; onFinished: () => void; onSessionClosed: () => void; onStockConflict: (details: unknown) => void;
}) {
  const { api, me, mode, accountId, organizationId, offlineSession } = useSession();
  const browserOnline = useConnectivity((s) => s.browserOnline);
  const serviceOnline = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const online = mode === 'demo' ? browserOnline : serviceOnline;
  const { fmt, currency, locale } = useMoney();
  const toast = useToast();
  const qc = useQueryClient();
  const { printerTransport, printerCols, autoPrintReceipt, autoKickDrawer } = usePrefs();
  const estimate = useMemo(() => estimateTotals(cart), [cart]);
  const discounts = useMemo(() => effectiveLineDiscounts(cart), [cart]);
  const hasDiscount = discounts.some((d) => d > 0);
  const needsOverride = me?.role === 'cashier' && hasDiscount;
  const cashRoundingStep = me?.organization?.cashRoundingMinor ?? 0;

  const [splitMode, setSplitMode] = useState(false);
  const [method, setMethod] = useState<TenderMethod>('cash');
  const [tenderMinor, setTenderMinor] = useState(0);
  const [digits, setDigits] = useState('');
  const [reference, setReference] = useState('');
  const [splits, setSplits] = useState<SplitDraft[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [provisionalAck, setProvisionalAck] = useState(false);
  const [overrideToken, setOverrideToken] = useState<string | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('entry');
  const [key, setKey] = useState(newId);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const unit = 10 ** minorDigits(currency, locale);
  const decimals = minorDigits(currency, locale);

  useEffect(() => {
    if (open) {
      setPhase('entry');
      setSplitMode(false);
      setMethod('cash');
      const rounded = cashRoundingStep > 1 ? roundCashMinor(estimate.totalMinor, cashRoundingStep) : estimate.totalMinor;
      setTenderMinor(rounded);
      setDigits('');
      setReference('');
      setSplits([
        { id: 's1', method: 'manual_upi', amountText: '', reference: '' },
        { id: 's2', method: 'cash', amountText: '', reference: '' },
      ]);
      setConfirmed(false);
      setProvisionalAck(false);
      setOverrideToken(null);
      setOverrideOpen(false);
      setError(null);
      setReceipt(null);
      setKey(newId());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const [creditText,setCreditText]=useState('');
  const [pointsText,setPointsText]=useState('');
  const wallet=useWallet(cart.customer?.id,open&&online&&phase==='entry');
  const balance=wallet.data?.pages[0];
  const creditMinor=creditText?(/^[\d.]+$/.test(creditText)?parseMajor(creditText,currency):null)??-1:0;
  const redeemPoints=pointsText?(/^\d+$/.test(pointsText)?Number(pointsText):-1):0;
  const spending=!!creditText||!!pointsText;
  const preview=useMemo(()=>{
    if(!balance||!spending)return null;
    try{
      return calculateCustomerRewards({
        lines:cart.lines.map((l,i)=>({...l,discountMinor:discounts[i]??0})),currency,rules:balance.rules,
        pointsBalance:balance.points,creditBalanceMinor:balance.creditMinor,
        redeemPoints,applyCreditMinor:creditMinor,provisional:false,
      });
    }catch{return null;}
  },[balance,spending,cart.lines,discounts,currency,redeemPoints,creditMinor]);
  const walletValid=!spending || !!(preview&&online&&!offlineSession&&!wallet.isError&&!wallet.isFetching&&
    (!pointsText||redeemPoints>0&&preview.redeemedPoints===redeemPoints)&&(!creditText||creditMinor>0));
  const dueEstimate=preview?.totals??estimate;
  const rawTotal=preview?.payableBeforeCashRoundingMinor??estimate.totalMinor;
  const creditApplied=preview?.storeCreditAppliedMinor??0;
  const covered=!!preview && rawTotal===0;
  const creditRoundsDown=creditApplied>0&&!covered&&!splitMode&&method==='cash'&&cashRoundingStep>1&&roundCashMinor(rawTotal,cashRoundingStep)===0;
  const maxPoints=balance?Math.min(balance.points,Math.floor((estimate.subtotalMinor-estimate.discountMinor)/balance.rules.redeemValueMinorPerPoint)):0;
  const maxCredit=Math.min(balance?.creditMinor??0,dueEstimate.totalMinor);
  useEffect(()=>{
    if(open){setPointsText('');setCreditText('');}
  },[open,cart.customer?.id]);
  useEffect(()=>{
    setTenderMinor(cashRoundingStep>1?roundCashMinor(rawTotal,cashRoundingStep):rawTotal);
    setConfirmed(false);setDigits('');setReference('');
  },[rawTotal,creditText,pointsText,cashRoundingStep]);
  const splitEval = useMemo(() => {
    if (!splitMode) return null;
    const parsed = splits.map((s) => ({
      ...s,
      minor: s.amountText.trim() === '' ? 0 : parseMajor(s.amountText, currency, locale),
    }));
    const validNums = parsed.every((s) => s.minor !== null && s.minor > 0);
    const cashRows = parsed.filter((s) => s.method === 'cash');
    const nonCashRows = parsed.filter((s) => s.method !== 'cash');
    const nonCashSum = nonCashRows.reduce((a, s) => a + (s.minor ?? 0), 0);
    const cashSum = cashRows.reduce((a, s) => a + (s.minor ?? 0), 0);
    const hasCash = cashRows.length > 0;
    const duplicateCash = cashRows.length > 1;
    const remainingBeforeCash = Math.max(0, rawTotal - nonCashSum);
    const roundedRemaining = hasCash && cashRoundingStep > 1 ? roundCashMinor(remainingBeforeCash, cashRoundingStep) : remainingBeforeCash;
    const roundingMinor = hasCash && cashRoundingStep > 1 ? roundedRemaining - remainingBeforeCash : 0;
    const finalTotal = rawTotal + roundingMinor;
    const totalEntered = nonCashSum + cashSum;
    const nonCashExceeds = nonCashSum > rawTotal;
    const shortBy = Math.max(0, finalTotal - totalEntered);
    const change = hasCash ? Math.max(0, cashSum - Math.max(0, finalTotal - nonCashSum)) : 0;
    const exactNonCash = !hasCash && nonCashSum === rawTotal;
    const valid =
      parsed.length >= 1 &&
      parsed.length <= 5 &&
      validNums &&
      !duplicateCash &&
      !nonCashExceeds &&
      (hasCash ? totalEntered >= finalTotal : exactNonCash) &&
      (nonCashRows.length === 0 || confirmed);
    return { parsed, hasCash, nonCashRows, duplicateCash, nonCashExceeds, roundingMinor, finalTotal, shortBy, change, valid };
  }, [splitMode, splits, currency, locale, rawTotal, cashRoundingStep, confirmed]);

  const singleRoundingMinor = !splitMode && method === 'cash' && cashRoundingStep > 1
    ? roundCashMinor(rawTotal, cashRoundingStep) - rawTotal
    : 0;
  const payableTotal = covered?0:splitMode ? (splitEval?.finalTotal ?? rawTotal) : (rawTotal + singleRoundingMinor);
  const singleChange = method === 'cash' ? Math.max(0, tenderMinor - payableTotal) : 0;

  const tendersList: CheckoutTenderLine[] = covered ? (creditApplied?[]:[{method:'cash',amountMinor:0}]) : splitMode && splitEval
      ? splitEval.parsed.map((s) => ({
          method: s.method,
          amountMinor: s.minor??0,
          ...(s.method !== 'cash' ? { attestedByCashier: confirmed } : {}),
          ...(s.reference.trim() ? { reference: s.reference.trim() } : {}),
        }))
      : [{
          method,
          amountMinor: method === 'cash' ? tenderMinor : rawTotal,
          ...(method !== 'cash' ? { attestedByCashier: confirmed } : {}),
          ...(method !== 'cash' && reference.trim() ? { reference: reference.trim() } : {}),
        }];

  if(creditApplied)tendersList.unshift({method:'store_credit',amountMinor:creditApplied});
  const quoteBody:CheckoutQuoteRequest={
    ...(redeemPoints?{loyaltyRedeemPoints:redeemPoints}:{}),
    ...(spending?{tenders:tendersList.map(({method,amountMinor})=>({method,amountMinor}))}:{}),
    registerSessionId:sessionId,idempotencyKey:key,lines:cart.lines.map((l,i)=>({variantId:l.variantId,quantity:l.quantity,...(discounts[i]?{discountMinor:discounts[i]}:{}),...(l.serialItemIds?.length?{serialItemIds:l.serialItemIds}:{})})),...(cart.customer?{customerId:cart.customer.id}:{})};
  const quoteQ=useQuery({
    queryKey:['checkout-quote',accountId,organizationId,quoteBody,spending?balance?.revision:null],queryFn:({signal})=>fetchCheckoutQuote(quoteBody,signal),
    enabled:walletValid&&open&&phase==='entry'&&mode==='live'&&online&&!offlineSession&&cart.lines.length>0,
    retry:false,staleTime:Infinity,gcTime:0,refetchOnWindowFocus:false,refetchOnReconnect:false
  });
  const quote=quoteQ.data;
  const [expiredToken,setExpiredToken]=useState<string|null>(null);
  useEffect(()=>{
    if(!quote)return;
    const timer=window.setTimeout(()=>setExpiredToken(quote.quoteToken),Math.max(0,quote.expiresAt*1000-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[quote]);
  const quoteExpired=!!quote&&(expiredToken===quote.quoteToken||quote.expiresAt*1000<=Date.now());
  const quoteMatches=!!quote&&quote.currency===currency&&quote.cashRoundingMinor===cashRoundingStep&&
    (!preview||(quote.earnedPoints===preview.earnedPoints&&quote.redeemedPoints===preview.redeemedPoints&&quote.storeCreditAppliedMinor===creditApplied))&&
    quote.totalMinor===dueEstimate.totalMinor&&quote.taxMinor===dueEstimate.taxMinor&&quote.subtotalMinor===dueEstimate.subtotalMinor&&quote.discountMinor===dueEstimate.discountMinor&&
    quote.lines.length===cart.lines.length&&quote.lines.every((l,i)=>l.variantId===cart.lines[i]?.variantId&&l.quantity===cart.lines[i]?.quantity&&l.unitPriceMinor===cart.lines[i]?.unitPriceMinor&&l.discountMinor===(preview?.lines[i]?.discountMinor??discounts[i]??0)&&l.taxMode===(cart.lines[i]?.taxMode??'exclusive'));
  const verifiedQuote=mode!=='live'||(!offlineSession&&quoteMatches&&!quoteExpired&&!quoteQ.isFetching&&!quoteQ.isError);
  const canCharge = !creditRoundsDown && walletValid && tendersList.length<=5 && cart.lines.length > 0 && (online||!cart.lines.some(l=>l.trackingMode==='serial'||l.batchTracking||l.measurementMode==='weighted')) && (!online||verifiedQuote) && (!needsOverride || Boolean(overrideToken)) && (covered || (
    !online
      ? (!splitMode && provisionalEnabledFor(mode) && method === 'cash' && provisionalAck && tenderMinor >= payableTotal)
      : splitMode
        ? Boolean(splitEval?.valid)
        : (method === 'cash' ? tenderMinor >= payableTotal : confirmed)
  ));
  const busy = phase === 'submitting';

  const finish = () => { onFinished(); onClose(); };

  const handleHardwareEffects = async (confirmedReceipt: Receipt) => {
    if (printerTransport === 'browser') return;
    const hasCashPayment = confirmedReceipt.order.payments.some((p) => p.method === 'cash' && p.amountMinor > 0);
    try {
      if (autoPrintReceipt) {
        await printEscPosReceipt(confirmedReceipt, fmt, {
          transport: printerTransport,
          widthCols: printerCols,
          openDrawer: autoKickDrawer && hasCashPayment,
          demo: mode === 'demo',
        });
      } else if (autoKickDrawer && hasCashPayment) {
        await kickCashDrawerHardware(printerTransport);
      }
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Thermal printer action failed', 'danger');
    }
  };

  const charge = async () => {
    if (!canCharge || (mode==='live'&&online&&(!quote||quote.expiresAt*1000<=Date.now()))) return;
    setPhase('submitting');
    setError(null);
    const primary = tendersList[0]!;
    const body: CheckoutBody = {
      registerSessionId: sessionId,
      idempotencyKey: key,
      expectedPayableMinor: payableTotal+creditApplied,
      ...(redeemPoints?{loyaltyRedeemPoints:redeemPoints}:{}),
      ...(mode==='live'&&online&&quote?{quoteToken:quote.quoteToken}:{}),
      lines: cart.lines.map((l, i) => ({ variantId: l.variantId, quantity: l.quantity, ...(discounts[i] ? { discountMinor: discounts[i] } : {}),...(l.serialItemIds?.length?{serialItemIds:l.serialItemIds}:{}) })),
      tender: primary,
      ...(tendersList.length > 1 ? { tenders: tendersList } : {}),
      ...(cart.customer ? { customerId: cart.customer.id } : {}),
      ...(overrideToken ? { overrideToken } : {}),
    };
    const summary: SaleSummary = {
      estimatedTotalMinor: payableTotal+creditApplied,
      currency,
      itemCount: cartItemCount(cart.lines),
      lines: cart.lines.map((l) => ({ name: l.name, quantity: l.quantity })),
      method: primary.method,
      createdLabel: new Date().toISOString(),
    };
    const res = await submitCheckout({
      api, scope, body, summary,
      online: mode === 'demo' ? browserOnline : isOnline(),
      provisionalEnabled: !splitMode && provisionalEnabledFor(mode) && provisionalAck,
    });
    if (res.kind === 'confirmed') {
      setReceipt(res.receipt);
      setPhase('receipt');
      onConfirmed?.(res.receipt);
      void qc.invalidateQueries({ queryKey: ['wallet'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['report'] });
      void handleHardwareEffects(res.receipt);
    } else if (res.kind === 'unconfirmed') {
      setPendingKey(res.pendingKey);
      setError(res.error);
      setPhase('unconfirmed');
    } else if (res.kind === 'provisional') {
      setPendingKey(res.pendingKey);
      setPhase('provisional');
    } else {
      setError(res.error);
      if (res.pendingKey) {
        setPendingKey(res.pendingKey);
        setPhase('conflict');
      } else {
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
    if (!(mode === 'demo' ? browserOnline : isOnline()) || offlineSession) {
      setPhase('unconfirmed');
      return;
    }
    if (mode === 'live') {
      const current = await api.me().catch(() => null);
      if (!current || current.user.id !== accountId || current.organization?.id !== organizationId) {
        setPhase('unconfirmed');
        return;
      }
    } else if (mode !== 'demo' || accountId !== 'demo') {
      setPhase('unconfirmed');
      return;
    }
    const res = await retryPendingSale(api, rec, scope, true);
    if (res.outcome === 'confirmed') {
      setReceipt(res.receipt);
      setPhase('receipt');
      onConfirmed?.(res.receipt);
      void qc.invalidateQueries({ queryKey: ['wallet'] });
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    } else if (res.outcome === 'busy') {
      setPhase('unconfirmed');
    } else {
      setError(res.error);
      setPhase(res.outcome === 'conflict' ? 'conflict' : 'unconfirmed');
    }
  };

  const fillRemaining = (draftId: string) => {
    const others = splits.filter((s) => s.id !== draftId).reduce((a, s) => a + (parseMajor(s.amountText, currency, locale) ?? 0), 0);
    const rem = Math.max(0, rawTotal - others);
    const target = splits.find((s) => s.id === draftId);
    const rounded = target?.method === 'cash' && cashRoundingStep > 1 ? roundCashMinor(rem, cashRoundingStep) : rem;
    setSplits((cur) => cur.map((s) => (s.id === draftId ? { ...s, amountText: (rounded / 10 ** decimals).toFixed(decimals) } : s)));
  };

  const title = phase === 'receipt' ? 'Payment recorded' : phase === 'unconfirmed' ? 'Payment not confirmed' : phase === 'provisional' ? 'Saved on this device only' : phase === 'conflict' ? 'Manager review required' : 'Take payment';
  const mismatch = receipt && receipt.order.totalMinor !== payableTotal+creditApplied;

  return (
    <>
      <Dialog
        open={open}
        onClose={phase === 'receipt' ? finish : onClose}
        title={title}
        dismissible={!busy && phase !== 'unconfirmed'}
        wide={phase === 'receipt' || splitMode}
        footer={phase === 'entry' || phase === 'submitting' ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button size="lg" loading={busy} disabled={!canCharge} onClick={charge} data-testid="charge">
              {busy ? 'Waiting for server…' : covered ? 'Complete sale' : `Charge ${fmt(payableTotal)}`}
            </Button>
          </>
        ) : phase === 'receipt' ? <Button size="lg" onClick={finish} data-autofocus>New sale</Button>
          : phase === 'provisional' ? <Button size="lg" onClick={finish} data-autofocus>Start next sale</Button>
            : phase === 'conflict' ? <Button size="lg" onClick={finish}>Leave in manager review queue</Button>
              : <>
                <Button variant="secondary" onClick={() => { onFinished(); onClose(); }}>Keep as unsynced &amp; continue</Button>
                <Button icon={<RefreshCw size={16} aria-hidden />} disabled={!online || offlineSession} onClick={retry}>Retry safely</Button>
              </>}
      >
        {(phase === 'entry' || phase === 'submitting') && (
          <div className="stack">
            {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
            <div className="pay-amount">
              <span className="muted">
                Amount due <small>({mode==='live'&&online&&verifiedQuote?'server quote':'estimate — server confirms total'}{singleRoundingMinor || splitEval?.roundingMinor ? ` · cash rounded ${fmt(singleRoundingMinor || splitEval?.roundingMinor || 0)}` : ''})</small>
              </span>
              <strong data-testid="amount-due">{fmt(payableTotal)}</strong>
            </div>
            {mode==='live'&&cart.customer&&online&&!offlineSession&&(
              wallet.isError?<Banner tone="warn" title="Customer balance unavailable" actions={<Button onClick={()=>void wallet.refetch()}>Retry</Button>}/>:
              balance && (balance.creditMinor>0||balance.rules.enabled||spending)?
              <fieldset className="wallet-pay" disabled={busy}>
                <legend>{cart.customer.name}</legend>
                {(balance.rules.enabled||pointsText)&&<div className="wallet-row">
                  <span>{balance.points.toLocaleString()} pts · {fmt(balance.rules.redeemValueMinorPerPoint)} each</span>
                  {maxPoints>=balance.rules.minRedeemPoints||pointsText?<div className="wallet-use">
                    <Input aria-label="Points to redeem" inputMode="numeric" placeholder="Points" value={pointsText} onChange={e=>{setPointsText(e.target.value);setCreditText('');}}/>
                    <Button size="sm" variant="secondary" onClick={()=>{setPointsText(pointsText?'':String(maxPoints));setCreditText('');}}>{pointsText?'Clear':'Use max'}</Button>
                  </div>:<small>Minimum {balance.rules.minRedeemPoints} pts</small>}
                </div>}
                {(balance.creditMinor>0||creditText)&&<div className="wallet-row">
                  <span>{fmt(balance.creditMinor)} store credit</span>
                  <div className="wallet-use">
                    <Input aria-label="Store credit amount" inputMode="decimal" placeholder={currency} value={creditText} onChange={e=>setCreditText(e.target.value)}/>
                    <Button size="sm" variant="secondary" disabled={!maxCredit&&!creditText} onClick={()=>setCreditText(creditText?'':(maxCredit/unit).toFixed(decimals))}>{creditText?'Clear':'Use credit'}</Button>
                  </div>
                </div>}
                {creditRoundsDown&&<small role="alert">The cash remainder rounds to zero. Change the credit amount or choose another payment method.</small>}
                {tendersList.length>5&&<small role="alert">Remove a payment line to use credit. A sale supports five payments in total.</small>}
                {preview&&walletValid&&<small aria-live="polite">{fmt(preview.redemptionDiscountMinor)} points discount · {fmt(creditApplied)} credit applied · {preview.earnedPoints} pts earned</small>}
                {!walletValid&&!wallet.isFetching&&<small role="alert">{pointsText&&(redeemPoints<balance.rules.minRedeemPoints||redeemPoints>maxPoints)?'Enter whole points within the available balance and redemption limits.':'Check the amount against the available credit and sale total.'}</small>}
              </fieldset>:null)}
            {mode==='live'&&online&&walletValid?<>{verifiedQuote?<Banner tone="success" title="Server quote verified">Price, tax and cart checked. Inventory is not reserved until checkout.</Banner>:<Banner tone="warn" title={quoteQ.isError?'Unable to verify payment quote':quoteExpired?'Payment quote expired':quote&&!quoteMatches?'Cart prices or tax changed':'Verifying payment quote'} actions={quoteQ.isError||quoteExpired?<Button size="sm" variant="secondary" disabled={busy} onClick={()=>{setConfirmed(false);if(spending)void wallet.refetch();void quoteQ.refetch();}}>Refresh before taking payment</Button>:undefined}>{quoteQ.isError?describeError(quoteQ.error).message:quote&&!quoteMatches?'Return to the cart and reload or re-add changed items before accepting payment.':quoteExpired?'Do not take payment using the old amount. If money was already received, reconcile it before refreshing.':'Do not accept payment until the server quote is verified.'}</Banner>}</>:null}
            {needsOverride ? (
              <Banner
                tone={overrideToken ? 'success' : 'warn'}
                title={overrideToken ? 'Discount approved by manager' : 'Manager approval required for discounts'}
                actions={!overrideToken ? <Button size="sm" icon={<ShieldCheck size={16} aria-hidden />} onClick={() => setOverrideOpen(true)}>Approve with Manager PIN</Button> : undefined}
              >
                {overrideToken ? 'Single-use manager approval attached to this checkout.' : 'Cashiers require a manager PIN or credentials before charging a discounted cart.'}
              </Banner>
            ) : null}
            {!online&&spending&&<Banner tone="warn" title="Reconnect to use customer balances">Cancel payment to remove the redemption and start again.</Banner>}
            {!online ? (
              <Banner tone="warn" title="Offline · transactions are not confirmed">
                {provisionalEnabledFor(mode)
                  ? 'Cash may be accepted provisionally after you acknowledge the risk. Stock is not reserved, and the last known shift may have closed. Split, card and UPI payments cannot be accepted offline.'
                  : 'Offline checkout is disabled for this merchant. Reconnect before accepting payment. No final receipt or stock reservation is possible while disconnected.'}
              </Banner>
            ) : covered?null:(
              <div className="row-between">
                <span className="muted">{splitMode ? 'Split across multiple tender methods' : 'Single payment method'}</span>
                <Button
                  size="sm"
                  variant={splitMode ? 'primary' : 'secondary'}
                  icon={<Split size={15} aria-hidden />}
                  disabled={busy}
                  onClick={() => { setSplitMode(!splitMode); setConfirmed(false); }}
                >
                  {splitMode ? 'Use single payment' : 'Split payment'}
                </Button>
              </div>
            )}

            {covered ? null : splitMode && online ? (
              <div className="stack" style={{ gap: 10 }}>
                {splits.map((s, idx) => (
                  <div key={s.id} className="sf-panel row" style={{ padding: 12, gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <Field label={`Method ${idx + 1}`}>
                      <Select value={s.method} onChange={(e) => setSplits((cur) => cur.map((x) => (x.id === s.id ? { ...x, method: e.target.value as TenderMethod } : x)))} style={{ width: 150 }}>
                        {METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </Select>
                    </Field>
                    <Field label={`Amount (${currency})`}>
                      <Input inputMode="decimal" value={s.amountText} onChange={(e) => setSplits((cur) => cur.map((x) => (x.id === s.id ? { ...x, amountText: e.target.value } : x)))} style={{ width: 130 }} />
                    </Field>
                    {s.method !== 'cash' ? (
                      <Field label="Ref / UTR (optional)">
                        <Input value={s.reference} maxLength={80} placeholder="Auth code / UTR" onChange={(e) => setSplits((cur) => cur.map((x) => (x.id === s.id ? { ...x, reference: e.target.value } : x)))} style={{ width: 160 }} />
                      </Field>
                    ) : null}
                    <Button size="sm" variant="ghost" onClick={() => fillRemaining(s.id)}>Remaining</Button>
                    {splits.length > 2 ? <IconButton label="Remove tender" onClick={() => setSplits((cur) => cur.filter((x) => x.id !== s.id))}><Trash2 size={16} /></IconButton> : null}
                  </div>
                ))}
                {splits.length < (creditApplied?4:5) ? (
                  <div>
                    <Button size="sm" variant="secondary" icon={<Plus size={15} aria-hidden />} onClick={() => setSplits((cur) => [...cur, { id: newId(), method: 'external_card', amountText: '', reference: '' }])}>
                      Add payment line
                    </Button>
                  </div>
                ) : null}
                {splitEval?.duplicateCash ? <span className="sf-error-text">Combine cash into a single cash line.</span> : null}
                {splitEval?.nonCashExceeds ? <span className="sf-error-text">Card/UPI amounts cannot exceed the order total.</span> : null}
                <div className="row-between"><span className="muted">Remaining due</span><strong className="mono">{fmt(splitEval?.shortBy ?? rawTotal)}</strong></div>
                {splitEval?.hasCash ? <div className="row-between"><span className="muted">Cash change due</span><strong className="mono">{fmt(splitEval.change)}</strong></div> : null}
                {splitEval && splitEval.nonCashRows.length > 0 ? (
                  <Checkbox checked={confirmed} disabled={busy||!verifiedQuote} onChange={(e) => setConfirmed(e.target.checked)} label="I confirm the card/UPI amounts above were confirmed on the external terminal or UPI app." />
                ) : null}
              </div>
            ) : (
              <>
                <div role="radiogroup" aria-label="Payment method" className="method-tabs">
                  {METHODS.map((m) => (
                    <button key={m.id} type="button" role="radio" aria-checked={method === m.id} className="method" onClick={() => setMethod(m.id)} disabled={busy || (online&&!verifiedQuote) || (!online && m.id !== 'cash')}>
                      <m.icon size={22} aria-hidden />{m.label}
                    </button>
                  ))}
                </div>
                {method === 'cash' ? (
                  <div className="stack" style={{ gap: 12 }}>
                    <div className="row-between"><span>Cash received</span><strong className="mono" data-testid="tendered">{fmt(tenderMinor)}</strong></div>
                    <div className="quick-cash">
                      <Button size="sm" variant="secondary" onClick={() => { setTenderMinor(roundCash(payableTotal, 0)); setDigits(''); }}>Exact</Button>
                      {cashSuggestions(payableTotal, currency, locale).map((s) => <Button key={s} size="sm" variant="secondary" onClick={() => { setTenderMinor(s); setDigits(''); }}>{fmt(s)}</Button>)}
                    </div>
                    <NumericKeypad value={digits} onChange={(d) => { setDigits(d); setTenderMinor(d ? Number(d) * unit : 0); }} />
                    <div className="row-between"><span className="muted">Change due</span><strong className="mono" data-testid="change">{fmt(singleChange)}</strong></div>
                    {tenderMinor < payableTotal ? <span className="sf-error-text">Cash received is less than the amount due.</span> : null}
                    {!online && provisionalEnabledFor(mode) ? (
                      <Checkbox checked={provisionalAck} onChange={(e) => setProvisionalAck(e.target.checked)}
                        label="I have received this cash and understand this is NOT a completed sale, stock reservation or final receipt. It may need refund/review after reconnection." />
                    ) : null}
                  </div>
                ) : (
                  <div className="stack" style={{ gap: 12 }}>
                    <Banner tone="warn" title="Manual confirmation.">Storefront does not verify {method === 'external_card' ? 'card' : 'UPI'} payments. Only continue once the payment has been confirmed on {method === 'external_card' ? 'your card terminal' : 'your UPI app'}.</Banner>
                    <Field label="Reference / UTR / Auth code (optional)">
                      <Input value={reference} maxLength={80} placeholder="e.g. UTR or terminal approval #" onChange={(e) => setReference(e.target.value)} />
                    </Field>
                    <Checkbox checked={confirmed} disabled={busy||!verifiedQuote} onChange={(e) => setConfirmed(e.target.checked)} label={`I confirm ${fmt(rawTotal)} was received by ${tenderLabel[method].toLowerCase()}`} data-autofocus />
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {phase === 'receipt' && receipt ? (
          <div className="stack">
            <div className="change-due payment-confirmed" role="status">
              <CheckCircle2 size={26} aria-hidden />
              <div>Confirmed by the server · {receipt.order.number}</div>
              {receipt.order.payments.find((p) => (p.changeMinor ?? 0) > 0)?.changeMinor ? (
                <><div style={{ marginTop: 6 }}>Change due</div><strong data-testid="change-due">{fmt(receipt.order.payments.find((p) => (p.changeMinor ?? 0) > 0)!.changeMinor!)}</strong></>
              ) : <strong>{fmt(receipt.order.totalMinor)}</strong>}
            </div>
            {mismatch ? <Banner tone="warn" title="Totals updated by the server.">The estimate was {fmt(payableTotal+creditApplied)} but the final total is {fmt(receipt.order.totalMinor)} (prices or tax changed). The receipt below is correct.</Banner> : null}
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
            <div className="pay-amount"><span className="muted">Cash to take</span><strong>{fmt(payableTotal)}</strong><span className="muted">Change due {fmt(singleChange)}</span></div>
            <StatusBadge tone="warn">Reference {key.slice(0, 8)} · Pending</StatusBadge>
          </div>
        ) : null}
      </Dialog>
      <ManagerOverrideDialog
        open={overrideOpen}
        action="discount"
        registerSessionId={sessionId}
        description="Approve discounts on this cart for the current checkout."
        onCancel={() => setOverrideOpen(false)}
        onApproved={(tok) => { setOverrideToken(tok); setOverrideOpen(false); }}
      />
    </>
  );
}

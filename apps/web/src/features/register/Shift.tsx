import { PageHead } from '../../components/PageHead';
import { useEffect, useState } from 'react';
import { StorefrontApiError } from '../../lib/api';
import { clearDrawerPending, findUnconfirmedClose, readDrawerPending, stageDrawerPending, type PendingDrawerMovement, type PendingDrawerClose } from '../../state/cash-requests';
import { newId } from '../../lib/format';
import { Banknote, Printer } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Dialog, EmptyState, Field, Input, NumericKeypad, Select, StatusBadge, useToast } from '@storefront/ui';
import type { CashMovement, Register, RegisterSession } from '../../api';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';
import { digitsToMinor, minorDigits, parseMajor } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import { isOutcomeUnknown } from '../../state/sales-queue';
import { tenderLabel } from '../../lib/receipt-text';
import { formatDateTime } from '../../lib/format';
import { usePrefs } from '../../state/prefs';
import { kickCashDrawerHardware } from '../../lib/printer';
import { ManagerOverrideDialog } from './ManagerOverrideDialog';

export function OpenShift({ registers, registerId, onPick }: { registers: Register[]; registerId: string | null; onPick: (id: string) => void }) {
  const { api, can, accountId, organizationId } = useSession();
  const { fmt, currency, locale } = useMoney();
  const qc = useQueryClient();
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [recovery, setRecovery] = useState<PendingDrawerClose|null>(()=>
    registerId?findUnconfirmedClose(accountId,organizationId,registerId):null);
  const [recoveryBusy,setRecoveryBusy]=useState(false);
  const [recovered,setRecovered]=useState<RegisterSession|null>(null);
  useEffect(()=>{
    setRecovery(registerId?findUnconfirmedClose(accountId,organizationId,registerId):null);
  },[accountId,organizationId,registerId]);
  const recoverPreviousClose=async()=>{
    if(!recovery)return;
    setRecoveryBusy(true);setError(null);
    try{
      const report=await api.closeSession(recovery.sessionId,{
        countedCashMinor:recovery.countedCashMinor,notes:recovery.notes,
        idempotencyKey:recovery.idempotencyKey
      });
      clearDrawerPending('close',{accountId,organizationId,sessionId:recovery.sessionId});
      setRecovery(null);setRecovered(report);
      if(registerId)await qc.invalidateQueries({queryKey:['session',registerId]});
    }catch(e){setError(describeError(e));}
    finally{setRecoveryBusy(false);}
  };
  const digitsPerMajor = minorDigits(currency, locale);
  // Keypad enters whole currency units; "exact" decimals can be typed in Settings/Shift screens if needed.
  const openingMinor = digitsToMinor(digits) * 10 ** digitsPerMajor;

  if (registers.length === 0) return <EmptyState title="No register yet">Create a register in Settings → Stores & registers before opening a shift.</EmptyState>;
  if (!can('register:open')) return <EmptyState title="You can't open a shift">Your role doesn't allow opening a register session. Ask a manager.</EmptyState>;

  const open = async () => {
    if (!registerId) return;
    setBusy(true); setError(null);
    try { await api.openSession({ registerId, openingCashMinor: openingMinor }); await qc.invalidateQueries({ queryKey: ['session', registerId] }); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="page shift-page">
      <PageHead art="store" eyebrow="Start your day" title="Open a shift" subtitle="Count the cash in the drawer and enter the opening float." />
      {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
      {recovery ? <div className="sf-panel stack" style={{padding:20}}>
        <Banner tone="warn" title="Unconfirmed previous shift close">This register may already have closed. The original close reference was recovered from this browser. Confirm that previous close before opening a new shift or recording new cash movements.</Banner>
        <p className="muted">Previously counted {fmt(recovery.countedCashMinor)} · original reference {recovery.idempotencyKey.slice(0,8)}</p>
        <Button disabled={recoveryBusy} loading={recoveryBusy} onClick={recoverPreviousClose}>Recover original close</Button>
      </div>:null}
      {recovered ? <Banner tone="success" title="Previous shift close confirmed">Expected {fmt(recovered.expectedCashMinor??0)} · counted {fmt(recovered.countedCashMinor??0)} · variance {fmt(recovered.varianceMinor??0)}. You can now start a new shift.</Banner>:null}
      <div className="sf-panel stack" style={{ padding: 24 }}>
        <Field label="Register"><Select value={registerId ?? ''} onChange={(e) => onPick(e.target.value)}><option value="" disabled>Choose a register</option>{registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <div className="pay-amount"><span className="muted">Opening cash</span><strong data-testid="opening-cash">{fmt(openingMinor)}</strong></div>
        <NumericKeypad value={digits} onChange={setDigits} />
        <Button size="lg" icon={<Banknote size={20} aria-hidden />} loading={busy} disabled={!registerId||Boolean(recovery)||recoveryBusy} onClick={open}>Open shift</Button>
      </div>
    </div>
  );
}

export function CloseShift({ open, session, onClose, onClosed }: { open: boolean; session: RegisterSession; onClose: () => void; onClosed: () => void }) {
  const { api, accountId, organizationId } = useSession();
  const scope={accountId,organizationId,sessionId:session.id};
  const { fmt, currency, locale } = useMoney();
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [report, setReport] = useState<RegisterSession | null>(null);
  const [movementLedger,setMovementLedger]=useState<CashMovement[]>([]);
  const [ledgerCursor,setLedgerCursor]=useState<string|null>(null);
  const [ledgerLoading,setLedgerLoading]=useState(false);
  const [ledgerError,setLedgerError]=useState(false);
  useEffect(()=>{
    if(!report)return;
    let disposed=false;setLedgerLoading(true);setLedgerError(false);
    void api.listCashMovements(session.id).then(page=>{
      if(disposed)return;
      setMovementLedger(page.data);setLedgerCursor(page.page.cursor);
    }).catch(()=>{
      if(!disposed)setLedgerError(true);
    }).finally(()=>{
      if(!disposed)setLedgerLoading(false);
    });
    return ()=>{disposed=true};
  },[api,report,session.id]);
  const loadMoreMovements=async()=>{
    if(!ledgerCursor||ledgerLoading)return;
    setLedgerLoading(true);setLedgerError(false);
    try{
      const page=await api.listCashMovements(session.id,ledgerCursor);
      setMovementLedger(current=>[...current,...page.data]);setLedgerCursor(page.page.cursor);
    }catch{setLedgerError(true);}
    finally{setLedgerLoading(false);}
  };
  const [pendingClose, setPendingClose] = useState<PendingDrawerClose|null>(()=>readDrawerPending<PendingDrawerClose>('close',scope));
  const [unknownClose, setUnknownClose] = useState(()=>Boolean(readDrawerPending<PendingDrawerClose>('close',scope)));
  const [unresolvedCash,setUnresolvedCash]=useState(()=>Boolean(readDrawerPending<PendingDrawerMovement>('movement',scope)));
  useEffect(()=>{
    if(open)setUnresolvedCash(Boolean(readDrawerPending<PendingDrawerMovement>('movement',scope)));
  },[open,accountId,organizationId,session.id]);
  useEffect(()=>{
    const saved=readDrawerPending<PendingDrawerClose>('close',{accountId,organizationId,sessionId:session.id});
    setPendingClose(saved);setUnknownClose(Boolean(saved));
    if(saved){
      setCounted(String(saved.countedCashMinor / 10**minorDigits(currency,locale)));
      setNotes(saved.notes??'');
    }
  },[accountId,organizationId,session.id,currency,locale]);
  const minor = parseMajor(counted, currency, locale);

  const submit = async () => {
    if (!pendingClose && minor === null) return;
    if(readDrawerPending<PendingDrawerMovement>('movement',scope)){
      setUnresolvedCash(true);
      setError(describeError(new StorefrontApiError('UNCONFIRMED_CASH_MOVEMENT',
       'This device has an unresolved cash in/out adjustment. Recover its original reference before closing this shift.',409)));
      return;
    }
    // Unknown outcomes always retry the ORIGINAL close key and body, not a new
    // count. D1 either returns the closed snapshot or rejects a competing close.
    const body=pendingClose??{countedCashMinor:minor!,notes:notes.trim()||undefined,idempotencyKey:newId(),sessionId:session.id,registerId:session.registerId};
    try{stageDrawerPending('close',scope,body);}
    catch{
      setError(describeError(new StorefrontApiError('DRAWER_JOURNAL_UNAVAILABLE',
       'Could not preserve this close reference locally. No request was sent. Resolve any previously pending close before retrying.',422)));
      return;
    }
    setPendingClose(body);
    setBusy(true); setError(null);
    try {
      setReport(await api.closeSession(session.id,{
        countedCashMinor:body.countedCashMinor,notes:body.notes,idempotencyKey:body.idempotencyKey
      }));
      clearDrawerPending('close',scope);
      setPendingClose(null); setUnknownClose(false);
    }catch(e){
      setError(describeError(e));
      if(isOutcomeUnknown(e))setUnknownClose(true);
      else{clearDrawerPending('close',scope);setPendingClose(null);setUnknownClose(false);}
    }finally{setBusy(false);}
  };
  return (
    <Dialog open={open} onClose={report ? onClosed : onClose} title={report ? 'Shift closed' : 'Close shift'} dismissible={!busy}
      description={report ? `Closed ${formatDateTime(report.closedAt ?? '', locale)}` : `Opened ${formatDateTime(session.openedAt, locale)} · opening cash ${fmt(session.openingCashMinor)}`}
      footer={report ? <Button onClick={onClosed}>Done</Button> : <><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={unresolvedCash||(!pendingClose && minor === null)} onClick={submit}>{unknownClose ? 'Retry original close' : 'Close shift'}</Button></>}>
      {report ? (
        <div className="stack" data-testid="shift-report">
          <Banner tone={report.varianceMinor ? 'warn' : 'success'} title={report.varianceMinor ? `Cash variance ${fmt(report.varianceMinor)}` : 'Cash balanced'}>Expected {fmt(report.expectedCashMinor ?? 0)} · counted {fmt(report.countedCashMinor ?? 0)}. The server calculated these figures.</Banner>
          {report.summary?.closeAuditCount!==undefined && report.summary.closeAuditCount!==1 ?
            <Banner tone="warn" title="Shift audit needs investigation">Expected one server close-audit event but found {report.summary.closeAuditCount}. Do not treat this shift as fully reconciled until a manager reviews the audit records.</Banner> : null}
          {report.summary?.cashSnapshotDriftMinor ?
            <Banner tone="danger" title="Cash ledger changed since shift close">Recorded cash movements, sales or refunds now differ from the immutable closing snapshot by {fmt(report.summary.cashSnapshotDriftMinor)}. Escalate to an owner before signing off this shift.</Banner> : null}
          <ul className="list">
            <li><span>Orders</span><strong>{report.summary?.orderCount ?? 0}</strong></li>
            <li><span>Total sales</span><strong className="mono">{fmt(report.summary?.totalMinor ?? 0)}</strong></li>
            {(report.summary?.byTender ?? []).map((t) => <li key={t.method}><span>{tenderLabel[t.method]}</span><span className="mono">{fmt(t.amountMinor)}</span></li>)}
            {report.summary?.cashInMinor !== undefined ? <>
              <li><span>Cash added to drawer</span><strong>{fmt(report.summary.cashInMinor)}</strong></li>
              <li><span>Cash removed from drawer</span><strong>{fmt(report.summary.cashOutMinor??0)}</strong></li>
              <li><span>Cash refunds</span><strong>{fmt(report.summary.cashRefundMinor??0)}</strong></li>
              <li><span>Drawer movements</span><strong>{report.summary.cashMovementCount??0}</strong></li>
            </> : null}
          </ul>
          <div className="stack" data-testid="cash-movement-ledger">
            <h3>Cash movement history</h3>
            <p className="muted">Server-recorded drawer adjustments, newest first. Use these references when investigating discrepancies.</p>
            {ledgerError ? <Banner tone="warn" title="Cash movements unavailable">The shift has closed successfully, but the movement history could not be loaded. Reopen the report when connected. Do not record replacement adjustments.</Banner> : null}
            {movementLedger.length>0 ? <ul className="list">
              {movementLedger.map(m=><li key={m.id}>
                <span>{m.reason}
                  <small className="muted"> · {m.id.slice(0,8)}{m.createdAt?' · '+formatDateTime(new Date(m.createdAt*1000).toISOString(),locale):''}</small>
                </span>
                <strong className="mono">{m.amountMinor>=0?'+':'−'}{fmt(Math.abs(m.amountMinor))}</strong>
              </li>)}
            </ul> : !ledgerLoading && !ledgerError ? <p className="muted">No separate drawer adjustments were recorded.</p> : null}
            {ledgerLoading ? <p className="muted">Loading cash movement history…</p> : null}
            {ledgerCursor ? <Button variant="secondary" disabled={ledgerLoading} onClick={loadMoreMovements}>Load older cash movements</Button> : null}
          </div>
          <Button variant="secondary" onClick={() => window.print()}>Print shift report</Button>
        </div>
      ) : (
        <div className="stack">
          {unresolvedCash ? <Banner tone="warn" title="Resolve cash in/out first">A cash adjustment on this device is not confirmed. Cancel this dialog, open Cash in / out, and retry its original reference before closing this shift.</Banner> : null}
          {unknownClose ? <Banner tone="warn" title="Shift-close outcome unknown">The close may already have committed. Retry the original reference to recover its exact snapshot; do not reopen this register or recount as a new close. {error?.message??''}</Banner> : error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <p className="muted">Count the cash in the drawer. Expected cash and any variance are calculated by the server after you confirm.</p>
          <Field label={`Counted cash (${currency})`} error={counted && minor === null ? 'Enter an amount like 1250.00' : undefined}><Input inputMode="decimal" value={counted} disabled={busy||unknownClose} onChange={(e) => setCounted(e.target.value)} data-autofocus /></Field>
          <Field label="Notes (optional)"><Input value={notes} disabled={busy||unknownClose} onChange={(e) => setNotes(e.target.value)} /></Field>
          <StatusBadge tone="info">Closing ends this register session. Open a new one to keep selling.</StatusBadge>
        </div>
      )}
    </Dialog>
  );
}

/** Pay-in/out: explicit safe retries always preserve the original D1 idempotency UUID. */
export function CashMovementDialog({ open, sessionId, onClose }: { open: boolean; sessionId: string; onClose: () => void }) {
  const { api, accountId, organizationId } = useSession();
  const scope={accountId,organizationId,sessionId};
  const { fmt, currency, locale } = useMoney();
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [unknown, setUnknown] = useState(()=>Boolean(readDrawerPending<PendingDrawerMovement>('movement',scope)));
  const [done, setDone] = useState<number | null>(null);
  const [pending, setPending] = useState<PendingDrawerMovement|null>(()=>readDrawerPending<PendingDrawerMovement>('movement',scope));
  useEffect(()=>{
    const saved=readDrawerPending<PendingDrawerMovement>('movement',{accountId,organizationId,sessionId});
    setPending(saved);setUnknown(Boolean(saved));
    if(saved){
      setDir(saved.amountMinor<0?'out':'in');
      setAmount(String(Math.abs(saved.amountMinor) / 10**minorDigits(currency,locale)));
      setReason(saved.reason);
    }
  },[accountId,organizationId,sessionId,currency,locale]);
  const minor = parseMajor(amount, currency, locale);
  const valid = minor !== null && minor > 0 && reason.trim().length >= 3;

  const submit = async () => {
    if (!pending && (!valid || minor === null)) return;
    const body=pending??{idempotencyKey:newId(),amountMinor:dir==='in'?minor!:-minor!,reason:reason.trim(),sessionId};
    try{stageDrawerPending('movement',scope,body);}
    catch{
      setError(describeError(new StorefrontApiError('DRAWER_JOURNAL_UNAVAILABLE',
       'Could not preserve the cash movement reference locally. No request was sent. Resolve an older pending movement or restore browser storage.',422)));
      return;
    }
    setPending(body);setBusy(true);setError(null);
    try {
      await api.addCashMovement(sessionId,{idempotencyKey:body.idempotencyKey,
       amountMinor:body.amountMinor,reason:body.reason});
      clearDrawerPending('movement',scope);
      setDone(body.amountMinor);setPending(null);setUnknown(false);
    }catch(e){
      setError(describeError(e));
      if(isOutcomeUnknown(e))setUnknown(true);
      else{clearDrawerPending('movement',scope);setPending(null);setUnknown(false);}
    }finally{setBusy(false);}
  };
  // Do not discard an unresolved reference on dismiss. Reopening this dialog
  // on the same shift offers a safe, same-key retry rather than another debit.
  const close = () => {
    if(!unknown){setDone(null);setAmount('');setReason('');setError(null);setPending(null);}
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} title="Cash in / out" description="Record money added to or taken from the drawer outside of sales (float top-up, bank drop, petty cash)." dismissible={!busy}
      footer={done !== null ? <Button onClick={close}>Done</Button> : <><Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!pending && !valid} onClick={submit}>{unknown ? 'Retry original reference' : valid && minor !== null ? `Record ${dir === 'in' ? '+' : '−'}${fmt(minor)}` : 'Record'}</Button></>}>
      {done !== null ? (
        <Banner tone="success" title="Recorded by the server." role="status">{done > 0 ? 'Cash in' : 'Cash out'} of {fmt(Math.abs(done))}. It will be included in the expected cash when you close the shift.</Banner>
      ) : (
        <div className="stack">
          {unknown ? <Banner tone="warn" title="Outcome unknown — retry same reference">The server may have recorded this movement. Retry the original reference to confirm it without applying a second drawer adjustment, including after refreshing this page. {error?.message??''}</Banner> : error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <div role="radiogroup" aria-label="Direction" className="method-tabs" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
            <button type="button" role="radio" aria-checked={dir === 'in'} className="method" onClick={() => setDir('in')} disabled={busy||unknown}>Cash in</button>
            <button type="button" role="radio" aria-checked={dir === 'out'} className="method" onClick={() => setDir('out')} disabled={busy||unknown}>Cash out</button>
          </div>
          <Field label={`Amount (${currency})`} error={amount && (minor === null || minor <= 0) ? 'Enter an amount above 0' : undefined}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy||unknown} data-autofocus /></Field>
          <Field label="Reason" hint="At least 3 characters. Shown in the audit trail." error={reason && reason.trim().length < 3 ? 'Add a short reason' : undefined}><Input value={reason} maxLength={180} onChange={(e) => setReason(e.target.value)} disabled={busy||unknown} /></Field>
        </div>
      )}
    </Dialog>
  );
}

export function NoSaleDrawerDialog({ open, sessionId, onClose }: { open: boolean; sessionId: string; onClose: () => void }) {
  const { api, me } = useSession();
  const { printerTransport } = usePrefs();
  const toast = useToast();
  const [reason, setReason] = useState('Change / till check');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [overrideToken, setOverrideToken] = useState<string | null>(null);
  const needsApproval = me?.role === 'cashier';
  useEffect(() => {
    if (!open) { setOverrideToken(null); setApprovalOpen(false); }
  }, [open, sessionId]);

  const submit = async () => {
    if (reason.trim().length < 3) return;
    if (needsApproval && !overrideToken) { setApprovalOpen(true); return; }
    setBusy(true);
    setError(null);
    try {
      await api.openCashDrawer(sessionId, { reason: reason.trim(), ...(overrideToken ? { overrideToken } : {}) });
      setOverrideToken(null);
      if (printerTransport !== 'browser') {
        await kickCashDrawerHardware(printerTransport).catch((err) => {
          toast.show(err instanceof Error ? err.message : 'Hardware drawer pulse failed', 'danger');
        });
      }
      toast.show('Drawer open recorded in audit log');
      onClose();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Dialog
      open={open}
      onClose={onClose}
      title="Open cash drawer (No Sale)"
      description="Records an audited drawer-open event without changing expected drawer cash."
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button icon={<Banknote size={16} aria-hidden />} loading={busy} disabled={reason.trim().length < 3} onClick={() => void submit()}>
            {needsApproval && !overrideToken ? 'Manager approval required' : 'Open drawer'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label="Reason" required hint="Minimum 3 characters">
          <Input value={reason} maxLength={180} onChange={(e) => setReason(e.target.value)} data-autofocus />
        </Field>
        {needsApproval ? <Banner tone="warn" title="Manager approval required">
          Cashiers must receive a single-use manager authorization before the drawer can open without a sale.
        </Banner> : null}
      </div>
    </Dialog>
    <ManagerOverrideDialog
        open={approvalOpen}
        action="drawer_open"
        registerSessionId={sessionId}
        description="Authorize this audited No Sale cash drawer opening."
        onCancel={() => setApprovalOpen(false)}
        onApproved={(token) => { setOverrideToken(token); setApprovalOpen(false); }}
      />
    </>
  );
}

export function ShiftReportDialog({ open, sessionId, onClose }: { open: boolean; sessionId: string | null; onClose: () => void }) {
  const { api } = useSession();
  const { fmt, locale } = useMoney();
  const [report, setReport] = useState<RegisterSession | null>(null);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    let alive = true;
    setLoading(true);
    setError(null);
    void Promise.all([api.getSessionSummary(sessionId), api.listCashMovements(sessionId)])
      .then(([sum, mov]) => {
        if (!alive) return;
        setReport(sum);
        setMovements(mov.data);
      })
      .catch((e) => { if (alive) setError(describeError(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [api, open, sessionId]);

  const isClosed = Boolean(report?.closedAt);

  return (
    <Dialog
      wide
      open={open}
      onClose={onClose}
      title={isClosed ? 'Z-Report (Closed shift)' : 'X-Report (Mid-shift summary)'}
      description={report ? `${report.registerName ?? 'Register'} · Opened ${formatDateTime(report.openedAt, locale)}` : undefined}
      footer={
        <>
          {report ? <Button variant="secondary" icon={<Printer size={16} aria-hidden />} onClick={() => window.print()}>Print report</Button> : null}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      {loading ? <p className="muted">Loading shift summary…</p> : error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : report ? (
        <div className="stack">
          <Banner tone={isClosed ? (report.varianceMinor ? 'warn' : 'success') : 'info'} title={isClosed ? (report.varianceMinor ? `Closed with variance ${fmt(report.varianceMinor)}` : 'Closed · Cash balanced') : 'Shift still open (X-Report)'}>
            Expected drawer cash: {fmt(report.expectedCashMinor ?? 0)}
            {isClosed && report.countedCashMinor !== undefined ? ` · Counted: ${fmt(report.countedCashMinor)}` : ''}
          </Banner>
          <ul className="list">
            <li><span>Opening float</span><strong className="mono">{fmt(report.openingCashMinor)}</strong></li>
            <li><span>Orders</span><strong>{report.summary?.orderCount ?? 0}</strong></li>
            <li><span>Gross sales</span><strong className="mono">{fmt(report.summary?.totalMinor ?? 0)}</strong></li>
            {(report.summary?.byTender ?? []).map((t) => (
              <li key={t.method}><span>{tenderLabel[t.method]}</span><span className="mono">{fmt(t.amountMinor)}</span></li>
            ))}
            <li><span>Cash added</span><span className="mono">{fmt(report.summary?.cashInMinor ?? 0)}</span></li>
            <li><span>Cash removed</span><span className="mono">{fmt(report.summary?.cashOutMinor ?? 0)}</span></li>
            <li><span>Cash refunds</span><span className="mono">{fmt(report.summary?.cashRefundMinor ?? 0)}</span></li>
          </ul>
          {movements.length > 0 ? (
            <div className="stack" style={{ gap: 6 }}>
              <h3>Drawer movements</h3>
              <ul className="list">
                {movements.map((m) => (
                  <li key={m.id}>
                    <span>{m.reason}<small className="muted">{m.createdAt ? ` · ${formatDateTime(new Date(m.createdAt * 1000).toISOString(), locale)}` : ''}</small></span>
                    <strong className="mono">{m.amountMinor >= 0 ? '+' : '−'}{fmt(Math.abs(m.amountMinor))}</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}

export function ShiftHistoryDialog({ open, storeId, onClose, onSelect }: { open: boolean; storeId: string; onClose: () => void; onSelect: (sessionId: string) => void }) {
  const { api } = useSession();
  const { fmt, locale } = useMoney();
  const [rows, setRows] = useState<RegisterSession[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    void api.listRegisterSessions({ storeId })
      .then((res) => { if (alive) setRows(res.data); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [api, open, storeId]);

  return (
    <Dialog wide open={open} onClose={onClose} title="Shift history (X / Z reports)" footer={<Button onClick={onClose}>Close</Button>}>
      {loading ? <p className="muted">Loading shifts…</p> : rows.length === 0 ? <EmptyState title="No shifts yet">Open a register shift to see history here.</EmptyState> : (
        <ul className="list">
          {rows.map((s) => (
            <li key={s.id}>
              <div>
                <strong>{s.registerName ?? 'Register'}</strong>{' '}
                <StatusBadge tone={s.closedAt ? 'neutral' : 'success'}>{s.closedAt ? 'Closed' : 'Open'}</StatusBadge>
                <small style={{ display: 'block' }}>
                  Opened {formatDateTime(s.openedAt, locale)}
                  {s.closedAt ? ` · Closed ${formatDateTime(s.closedAt, locale)}` : ''}
                  {s.varianceMinor !== undefined && s.closedAt ? ` · Variance ${fmt(s.varianceMinor)}` : ''}
                </small>
              </div>
              <Button size="sm" variant="secondary" onClick={() => onSelect(s.id)}>View report</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

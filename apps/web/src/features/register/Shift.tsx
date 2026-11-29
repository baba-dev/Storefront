import { useState } from 'react';
import { Banknote } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Dialog, EmptyState, Field, Input, NumericKeypad, Select, StatusBadge } from '@storefront/ui';
import type { Register, RegisterSession } from '../../api';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';
import { digitsToMinor, minorDigits, parseMajor } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import { tenderLabel } from '../../lib/receipt-text';
import { formatDateTime } from '../../lib/format';

export function OpenShift({ registers, registerId, onPick }: { registers: Register[]; registerId: string | null; onPick: (id: string) => void }) {
  const { api, can } = useSession();
  const { fmt, currency, locale } = useMoney();
  const qc = useQueryClient();
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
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
    <div className="page" style={{ maxWidth: 560 }}>
      <div><div className="eyebrow">Start your day</div><h1>Open a shift</h1><p>Count the cash in the drawer and enter the opening float.</p></div>
      {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
      <div className="sf-panel stack" style={{ padding: 24 }}>
        <Field label="Register"><Select value={registerId ?? ''} onChange={(e) => onPick(e.target.value)}><option value="" disabled>Choose a register</option>{registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></Field>
        <div className="pay-amount"><span className="muted">Opening cash</span><strong data-testid="opening-cash">{fmt(openingMinor)}</strong></div>
        <NumericKeypad value={digits} onChange={setDigits} />
        <Button size="lg" icon={<Banknote size={20} aria-hidden />} loading={busy} disabled={!registerId} onClick={open}>Open shift</Button>
      </div>
    </div>
  );
}

export function CloseShift({ open, session, onClose, onClosed }: { open: boolean; session: RegisterSession; onClose: () => void; onClosed: () => void }) {
  const { api } = useSession();
  const { fmt, currency, locale } = useMoney();
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [report, setReport] = useState<RegisterSession | null>(null);
  const minor = parseMajor(counted, currency, locale);

  const submit = async () => {
    if (minor === null) return;
    setBusy(true); setError(null);
    try { setReport(await api.closeSession(session.id, { countedCashMinor: minor, notes: notes.trim() || undefined })); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={report ? onClosed : onClose} title={report ? 'Shift closed' : 'Close shift'} dismissible={!busy}
      description={report ? `Closed ${formatDateTime(report.closedAt ?? '', locale)}` : `Opened ${formatDateTime(session.openedAt, locale)} · opening cash ${fmt(session.openingCashMinor)}`}
      footer={report ? <Button onClick={onClosed}>Done</Button> : <><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button loading={busy} disabled={minor === null} onClick={submit}>Close shift</Button></>}>
      {report ? (
        <div className="stack" data-testid="shift-report">
          <Banner tone={report.varianceMinor ? 'warn' : 'success'} title={report.varianceMinor ? `Cash variance ${fmt(report.varianceMinor)}` : 'Cash balanced'}>Expected {fmt(report.expectedCashMinor ?? 0)} · counted {fmt(report.countedCashMinor ?? 0)}. The server calculated these figures.</Banner>
          <ul className="list">
            <li><span>Orders</span><strong>{report.summary?.orderCount ?? 0}</strong></li>
            <li><span>Total sales</span><strong className="mono">{fmt(report.summary?.totalMinor ?? 0)}</strong></li>
            {(report.summary?.byTender ?? []).map((t) => <li key={t.method}><span>{tenderLabel[t.method]}</span><span className="mono">{fmt(t.amountMinor)}</span></li>)}
          </ul>
          <Button variant="secondary" onClick={() => window.print()}>Print shift report</Button>
        </div>
      ) : (
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <p className="muted">Count the cash in the drawer. Expected cash and any variance are calculated by the server after you confirm.</p>
          <Field label={`Counted cash (${currency})`} error={counted && minor === null ? 'Enter an amount like 1250.00' : undefined}><Input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} data-autofocus /></Field>
          <Field label="Notes (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <StatusBadge tone="info">Closing ends this register session. Open a new one to keep selling.</StatusBadge>
        </div>
      )}
    </Dialog>
  );
}

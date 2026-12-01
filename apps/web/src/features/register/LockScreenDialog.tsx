import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LockKeyhole, Unlock } from 'lucide-react';
import { Banner, Button, Dialog, Field, NumericKeypad, Select, StatusBadge } from '@storefront/ui';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';

export function LockScreenDialog({
  open,
  onUnlocked,
}: {
  open: boolean;
  onUnlocked: (switchedUser: boolean) => void;
}) {
  const { api, me, switchWithPin, signOut } = useSession();
  const operatorsQ = useQuery({
    queryKey: ['team-operators'],
    enabled: open,
    queryFn: () => api.listOperators(),
    staleTime: 30_000,
  });
  const operators = operatorsQ.data ?? [];
  const [userId, setUserId] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);

  useEffect(() => {
    if (open) {
      setPin('');
      setError(null);
      const current = operators.find((o) => o.id === me?.user.id && o.hasPin) ?? operators.find((o) => o.hasPin) ?? operators[0];
      if (current) setUserId(current.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, operators.length, me?.user.id]);

  const unlock = async () => {
    if (!userId || !/^\d{4,6}$/.test(pin)) return;
    setBusy(true);
    setError(null);
    const prevId = me?.user.id;
    try {
      await switchWithPin(userId, pin);
      onUnlocked(userId !== prevId);
    } catch (e) {
      setError(describeError(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => undefined}
      dismissible={false}
      title="Register locked"
      description="The current shift remains open. Enter a staff PIN to unlock or switch cashier."
      footer={
        <>
          <Button variant="ghost" onClick={() => void signOut()} disabled={busy}>Full sign out</Button>
          <Button
            icon={<Unlock size={16} aria-hidden />}
            loading={busy}
            disabled={!userId || !/^\d{4,6}$/.test(pin)}
            onClick={() => void unlock()}
          >
            Unlock register
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="row-between">
          <StatusBadge tone="info"><LockKeyhole size={14} aria-hidden /> Shift active</StatusBadge>
          {me ? <small className="muted">Last operator: {me.user.email}</small> : null}
        </div>
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        {operators.length > 0 && operators.every((o) => !o.hasPin) ? (
          <Banner tone="warn" title="No staff PINs configured">
            Set a 4–6 digit PIN in Settings → Team (or Appearance &amp; device) before locking the register.
          </Banner>
        ) : null}
        <Field label="Operator">
          <Select value={userId} onChange={(e) => { setUserId(e.target.value); setPin(''); setError(null); }}>
            <option value="" disabled>Select staff member</option>
            {operators.map((o) => (
              <option key={o.id} value={o.id} disabled={!o.hasPin}>
                {o.name} ({o.role}){o.hasPin ? '' : ' — PIN not set'}
              </option>
            ))}
          </Select>
        </Field>
        <div className="pay-amount">
          <span className="muted">Staff PIN (4–6 digits)</span>
          <strong>{pin ? '•'.repeat(pin.length) : '—'}</strong>
        </div>
        <NumericKeypad value={pin} onChange={setPin} maxLength={6} />
      </div>
    </Dialog>
  );
}

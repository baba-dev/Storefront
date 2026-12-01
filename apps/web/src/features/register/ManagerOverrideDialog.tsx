import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Banner, Button, Dialog, Field, Input, NumericKeypad, Select } from '@storefront/ui';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';

export function ManagerOverrideDialog({
  open,
  action,
  registerSessionId,
  title = 'Manager approval required',
  description = 'A manager or owner must approve this action.',
  onCancel,
  onApproved,
}: {
  open: boolean;
  action: 'discount' | 'refund' | 'drawer_open';
  registerSessionId?: string;
  title?: string;
  description?: string;
  onCancel: () => void;
  onApproved: (overrideToken: string) => void;
}) {
  const { api } = useSession();
  const operatorsQ = useQuery({
    queryKey: ['team-operators'],
    enabled: open,
    queryFn: () => api.listOperators(),
    staleTime: 30_000,
  });
  const managers = (operatorsQ.data ?? []).filter((o) => o.role === 'owner' || o.role === 'manager');
  const [mode, setMode] = useState<'pin' | 'password'>('pin');
  const [managerId, setManagerId] = useState('');
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);

  useEffect(() => {
    if (open) {
      setPin('');
      setPassword('');
      setError(null);
      const firstWithPin = managers.find((m) => m.hasPin);
      if (firstWithPin) {
        setManagerId(firstWithPin.id);
        setMode('pin');
      } else if (managers[0]) {
        setManagerId(managers[0].id);
        setEmail(managers[0].email);
        setMode('password');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, managers.length]);

  const canSubmit = mode === 'pin'
    ? Boolean(managerId && /^\d{4,6}$/.test(pin))
    : Boolean(email.includes('@') && password.length >= 1);

  const approve = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.requestManagerOverride({
        action,
        registerSessionId,
        ...(mode === 'pin' ? { managerUserId: managerId, pin } : { email: email.trim(), password }),
      });
      onApproved(res.overrideToken);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      dismissible={!busy}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button icon={<ShieldCheck size={16} aria-hidden />} loading={busy} disabled={!canSubmit} onClick={() => void approve()}>
            Approve
          </Button>
        </>
      }
    >
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <div role="radiogroup" aria-label="Approval method" className="method-tabs" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          <button type="button" role="radio" aria-checked={mode === 'pin'} className="method" onClick={() => setMode('pin')}>Manager PIN</button>
          <button type="button" role="radio" aria-checked={mode === 'password'} className="method" onClick={() => setMode('password')}>Email &amp; password</button>
        </div>
        {mode === 'pin' ? (
          <>
            <Field label="Manager">
              <Select value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                <option value="" disabled>Select manager</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id} disabled={!m.hasPin}>
                    {m.name} ({m.role}){m.hasPin ? '' : ' — PIN not set'}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="pay-amount">
              <span className="muted">Enter 4–6 digit PIN</span>
              <strong>{pin ? '•'.repeat(pin.length) : '—'}</strong>
            </div>
            <NumericKeypad value={pin} onChange={setPin} maxLength={6} />
          </>
        ) : (
          <>
            <Field label="Manager email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}

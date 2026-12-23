import { useState } from 'react';
import { Banner, Button, Field, Input } from '@storefront/ui';
import type { Api, Register } from '../../../api';
import { parseMajor } from '../../../lib/money';
import { WhereToChange } from '../WhereToChange';
import { useStepRun } from './useStepRun';

/** Step 4: name the register and open the first shift with the counted opening cash. Required to sell. */
export function RegisterStep({ api, register, currency, locale, onOpened, onBack }: { api: Api; register: Register; currency: string; locale: string; onOpened: () => void; onBack: () => void }) {
  const [name, setName] = useState(register.name);
  const [cash, setCash] = useState('0');
  const { busy, error, run } = useStepRun();
  const cashMinor = parseMajor(cash || '0', currency, locale);
  const valid = !!name.trim() && cashMinor !== null && cashMinor >= 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void run(async () => {
      if (name.trim() !== register.name) await api.updateRegister(register.id, { name: name.trim() });
      await api.openSession({ registerId: register.id, openingCashMinor: cashMinor! });
    }, onOpened);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div><div className="eyebrow">Step 4 of 4</div><h2>Open your register</h2><p className="muted">Count the cash in the drawer. Sales can only be rung up while a shift is open.</p></div>
      {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
      <Field label="Register name" hint="A till or checkout lane, e.g. “Front counter”." required><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={`Opening cash (${currency})`} hint="Enter 0 if the drawer is empty." error={cashMinor === null ? 'Enter a valid amount' : undefined}><Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} data-autofocus /></Field>
      <div className="row"><Button variant="secondary" type="button" onClick={onBack}>Back</Button><Button type="submit" loading={busy} disabled={!valid}>Open register</Button></div>
      <WhereToChange items={[{ tab: 'stores', label: 'Settings → Stores & registers' }]} note="Shifts are opened and closed from the register." />
    </form>
  );
}

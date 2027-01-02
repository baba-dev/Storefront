import { useState } from 'react';
import { Banner, Button, Field, Input } from '@storefront/ui';
import type { Api, Organization, Store } from '../../../api';
import { WhereToChange } from '../WhereToChange';
import { useStepRun } from './useStepRun';

/** Step 1: confirm the business and store names; currency is shown but locked. */
export function BusinessStep({ api, organization, store, onDone }: { api: Api; organization: Organization; store: Store; onDone: () => void }) {
  const [name, setName] = useState(organization.name);
  const [storeName, setStoreName] = useState(store.name);
  const { busy, error, fieldErrors, run } = useStepRun();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.updateOrganization({ name: name.trim() });
      if (storeName.trim() && storeName.trim() !== store.name) await api.updateStore(store.id, { name: storeName.trim() });
    }, onDone);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div><div className="eyebrow">Step 1 of 4</div><h2>Let's make it yours</h2><p className="muted">Your business name appears on receipts and reports.</p></div>
      {error && !Object.keys(fieldErrors).length ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
      <Field label="Business name" error={fieldErrors.name} required><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus autoComplete="organization" /></Field>
      <Field label="Store name" hint="The first shop or counter. You can add more stores later." required><Input value={storeName} onChange={(e) => setStoreName(e.target.value)} /></Field>
      <Field label="Currency" hint="Fixed after registration."><Input value={organization.currency} disabled aria-label="Currency (fixed after registration)" /></Field>
      <div className="row"><Button type="submit" loading={busy} disabled={!name.trim() || !storeName.trim()}>Continue</Button></div>
      <WhereToChange items={[{ tab: 'business', label: 'Settings → Business' }, { tab: 'stores', label: 'Settings → Stores & registers' }]} note="Currency can't be changed after registration." />
    </form>
  );
}

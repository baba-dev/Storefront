import { useState } from 'react';
import { Banner, Button, Field, Input, Select, Switch } from '@storefront/ui';
import type { Api, Organization } from '../../../api';
import { minorDigits, parseMajor } from '../../../lib/money';
import { WhereToChange } from '../WhereToChange';
import { useStepRun } from './useStepRun';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Step 2: default tax, tax-inclusive pricing, cash rounding, tax ID and fiscal year. */
export function TaxStep({ api, organization: org, onDone, onBack }: { api: Api; organization: Organization; onDone: () => void; onBack: () => void }) {
  const digits = minorDigits(org.currency, org.locale);
  const [pct, setPct] = useState(String((org.defaultTaxRateBps ?? 0) / 100));
  const [inclusive, setInclusive] = useState(org.taxInclusive ?? false);
  const [rounding, setRounding] = useState(org.cashRoundingMinor ? String(org.cashRoundingMinor / 10 ** digits) : '');
  const [taxId, setTaxId] = useState(org.taxId ?? '');
  // Indian businesses typically start the fiscal year in April; everyone else in January.
  const [fy, setFy] = useState(String(org.fiscalYearStartMonth ?? (org.currency === 'INR' ? 4 : 1)));
  const { busy, error, run } = useStepRun();
  const bps = Math.round(Number(pct) * 100);
  const rateOk = pct.trim() !== '' && Number.isFinite(bps) && bps >= 0 && bps <= 10000;
  const roundingMinor = rounding.trim() === '' ? 0 : parseMajor(rounding, org.currency, org.locale);
  const valid = rateOk && roundingMinor !== null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    void run(async () => {
      await api.updateOrganization({ defaultTaxRateBps: bps, taxInclusive: inclusive, cashRoundingMinor: roundingMinor ?? 0, taxId: taxId.trim() || null, fiscalYearStartMonth: Number(fy) });
    }, onDone);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div><div className="eyebrow">Step 2 of 4</div><h2>Tax and rounding</h2><p className="muted">Applied to every sale by the server. You can override the rate per product.</p></div>
      {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
      <Field label="Default tax rate (%)" error={!rateOk ? 'Enter a rate from 0 to 100' : undefined}><Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} data-autofocus /></Field>
      <Switch checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} label="Prices already include tax" />
      <Field label={`Cash rounding step (${org.currency})`} hint="Optional. For example 0.05 rounds cash totals to the nearest 5. Leave blank for none." error={roundingMinor === null ? 'Enter a valid amount' : undefined}>
        <Input inputMode="decimal" value={rounding} onChange={(e) => setRounding(e.target.value)} />
      </Field>
      <Field label="Tax ID / GSTIN / VAT (optional)" hint="Printed on customer receipts when set."><Input value={taxId} maxLength={40} onChange={(e) => setTaxId(e.target.value)} /></Field>
      <Field label="Fiscal year starts" hint="Sets the prefix of your receipt numbers."><Select value={fy} onChange={(e) => setFy(e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
      <div className="row"><Button variant="secondary" type="button" onClick={onBack}>Back</Button><Button type="submit" loading={busy} disabled={!valid}>Continue</Button></div>
      <WhereToChange items={[{ tab: 'tax', label: 'Settings → Tax & rounding' }, { tab: 'business', label: 'Settings → Business' }]} />
    </form>
  );
}

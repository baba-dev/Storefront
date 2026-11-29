import { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Banner, Button, Field, Input, Panel, Select, Textarea } from '@storefront/ui';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatMoney, minorDigits, parseMajor } from '../../lib/money';
import { newId } from '../../lib/format';
import type { ImportPreview } from '../../api';
import { Brand } from '../auth/Auth';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'JPY'];
const LOCALES: Record<string, string> = { INR: 'en-IN', USD: 'en-US', EUR: 'en-IE', GBP: 'en-GB', AED: 'en-AE', SGD: 'en-SG', AUD: 'en-AU', CAD: 'en-CA', JPY: 'ja-JP' };
const STEPS = ['Business', 'Tax', 'Store', 'Register', 'Products', 'Open shift'] as const;
const SAMPLE_CSV = 'name,sku,barcode,price\nCanvas tote,TOTE-1,8900000000011,12.99\nCeramic mug,MUG-1,8900000000028,8.50\n';

/** First-store onboarding. Every step writes through the real API; progress is derived from server state so a refresh resumes safely. */
export function Setup() {
  const { api, me, refresh, mode } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const org = me?.organization ?? null;
  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api.listStores() });
  const registers = useQuery({ queryKey: ['registers'], queryFn: () => api.listRegisters() });

  const [step, setStep] = useState(0);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const [biz, setBiz] = useState({ name: org?.name ?? '', currency: org?.currency ?? 'INR' });
  const [tax, setTax] = useState({ pct: String((org?.defaultTaxRateBps ?? 0) / 100), inclusive: org?.taxInclusive ?? false });
  const [storeF, setStoreF] = useState({ name: '', address: '' });
  const [regName, setRegName] = useState('Front counter');
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [opening, setOpening] = useState('0');
  const [createdStoreId, setCreatedStoreId] = useState<string | null>(null);
  const [createdRegisterId, setCreatedRegisterId] = useState<string | null>(null);

  const storeId = createdStoreId ?? stores.data?.[0]?.id ?? null;
  const registerId = createdRegisterId ?? registers.data?.find((r) => r.storeId === storeId)?.id ?? null;
  const locale = LOCALES[biz.currency] ?? 'en';
  const done = useMemo(() => new Set<number>([...(storeId ? [2] : []), ...(registerId ? [3] : [])]), [storeId, registerId]);

  if (mode === 'demo') return <Navigate to="/pos" replace />;
  if (stores.isPending || registers.isPending) return <main className="auth-wrap"><span role="status">Loading setup…</span></main>;

  const run = async (fn: () => Promise<void>, next?: number) => {
    setBusy(true); setError(null);
    try { await fn(); if (next !== undefined) setStep(next); } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const fe = error?.fieldErrors ?? {};

  return (
    <main className="wizard" id="main">
      <Brand />
      <div><div className="eyebrow">Let's set up your store</div><h1>Welcome{me ? `, ${me.user.name.split(' ')[0]}` : ''}</h1><p className="muted" style={{ marginTop: 6 }}>Six quick steps. You can change everything later in Settings.</p></div>
      <ol className="steps" aria-label="Setup progress">
        {STEPS.map((s, i) => <li key={s} aria-current={i === step ? 'step' : undefined} data-done={done.has(i) || i < step}>{done.has(i) || i < step ? <Check size={14} aria-hidden /> : <span aria-hidden>{i + 1}</span>}{s}</li>)}
      </ol>
      {error && !Object.keys(fe).length ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}

      <Panel>
        {step === 0 && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.updateOrganization({ name: biz.name.trim(), currency: biz.currency, locale }); await refresh(); }, 1); }}>
            <h2>Merchant identity</h2>
            <Field label="Business name" error={fe.name} required><Input value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} data-autofocus /></Field>
            <Field label="Currency" hint={`Prices are stored in ${minorDigits(biz.currency, locale) === 0 ? 'whole units' : 'minor units (e.g. cents)'}. Example: ${formatMoney(123456, biz.currency, locale)}`}>
              <Select value={biz.currency} onChange={(e) => setBiz({ ...biz, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
            </Field>
            <Button type="submit" loading={busy} disabled={!biz.name.trim()}>Continue</Button>
          </form>
        )}
        {step === 1 && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); const pct = Number(tax.pct); void run(async () => { if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new Error('bad'); await api.updateOrganization({ defaultTaxRateBps: Math.round(pct * 100), taxInclusive: tax.inclusive }); await refresh(); }, 2); }}>
            <h2>Tax</h2>
            <Field label="Default tax rate (%)" hint="Applied to products without their own rate. The server calculates final tax on every sale."><Input inputMode="decimal" value={tax.pct} onChange={(e) => setTax({ ...tax, pct: e.target.value })} /></Field>
            <Field label="Prices are"><Select value={tax.inclusive ? 'inc' : 'exc'} onChange={(e) => setTax({ ...tax, inclusive: e.target.value === 'inc' })}><option value="exc">Tax exclusive (tax added at checkout)</option><option value="inc">Tax inclusive</option></Select></Field>
            <div className="row"><Button variant="secondary" onClick={() => setStep(0)}>Back</Button><Button type="submit" loading={busy}>Continue</Button></div>
          </form>
        )}
        {step === 2 && (storeId ? (
          <div className="stack"><h2>Store</h2><Banner tone="success" title="Store ready.">{stores.data?.find((s) => s.id === storeId)?.name ?? 'Your store'} is set up.</Banner><div className="row"><Button variant="secondary" onClick={() => setStep(1)}>Back</Button><Button onClick={() => setStep(3)}>Continue</Button></div></div>
        ) : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { const s = await api.createStore({ name: storeF.name.trim(), address: storeF.address.trim() || undefined }); setCreatedStoreId(s.id); await qc.invalidateQueries({ queryKey: ['stores'] }); await refresh(); }, 3); }}>
            <h2>Your first store</h2>
            <Field label="Store name" error={fe.name} required><Input value={storeF.name} onChange={(e) => setStoreF({ ...storeF, name: e.target.value })} data-autofocus /></Field>
            <Field label="Address" hint="Shown on receipts."><Textarea value={storeF.address} onChange={(e) => setStoreF({ ...storeF, address: e.target.value })} style={{ minHeight: 72 }} /></Field>
            <div className="row"><Button variant="secondary" onClick={() => setStep(1)}>Back</Button><Button type="submit" loading={busy} disabled={!storeF.name.trim()}>Create store</Button></div>
          </form>
        ))}
        {step === 3 && (registerId ? (
          <div className="stack"><h2>Register</h2><Banner tone="success" title="Register ready.">{registers.data?.find((r) => r.id === registerId)?.name ?? 'Your register'} is set up.</Banner><div className="row"><Button variant="secondary" onClick={() => setStep(2)}>Back</Button><Button onClick={() => setStep(4)}>Continue</Button></div></div>
        ) : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { if (!storeId) throw new Error('no store'); const r = await api.createRegister({ storeId, name: regName.trim() }); setCreatedRegisterId(r.id); await qc.invalidateQueries({ queryKey: ['registers'] }); }, 4); }}>
            <h2>Register</h2>
            <Field label="Register name" hint="A till or checkout lane, e.g. “Front counter”." required><Input value={regName} onChange={(e) => setRegName(e.target.value)} data-autofocus /></Field>
            <div className="row"><Button variant="secondary" onClick={() => setStep(2)}>Back</Button><Button type="submit" loading={busy} disabled={!regName.trim() || !storeId}>Create register</Button></div>
          </form>
        ))}
        {step === 4 && (
          <div className="stack">
            <h2>Import your first products</h2>
            <p className="muted">Paste CSV with columns <code>name, sku, barcode, price</code>. You'll review every row before anything is created. Or skip and add products by hand later.</p>
            <Field label="CSV data"><Textarea value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} placeholder={SAMPLE_CSV} style={{ fontFamily: 'ui-monospace, monospace', minHeight: 140 }} /></Field>
            {preview ? (
              <div className="stack" style={{ gap: 8 }}>
                <Banner tone={preview.errorCount ? 'warn' : 'success'} title={`${preview.validCount} ready, ${preview.errorCount} with problems.`}>Rows with problems are skipped.</Banner>
                <ul className="list">{preview.rows.slice(0, 20).map((r) => <li key={r.row}><span>Row {r.row}: {r.name || '(no name)'}</span><span className={r.status === 'error' ? 'sf-error-text' : 'muted'}>{r.status === 'error' ? r.messages.join(', ') : 'OK'}</span></li>)}</ul>
              </div>
            ) : null}
            <div className="row">
              <Button variant="secondary" onClick={() => setStep(3)}>Back</Button>
              <Button variant="secondary" onClick={() => setCsv(SAMPLE_CSV)}>Use example</Button>
              {!preview ? <Button loading={busy} disabled={!csv.trim()} onClick={() => void run(async () => setPreview(await api.previewImport(csv)))}>Preview import</Button>
                : <Button loading={busy} disabled={preview.validCount === 0} onClick={() => void run(async () => { await api.commitImport(preview.importId); await qc.invalidateQueries({ queryKey: ['products'] }); }, 5)}>Import {preview.validCount} products</Button>}
              <Button variant="ghost" onClick={() => setStep(5)}>Skip</Button>
            </div>
          </div>
        )}
        {step === 5 && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => {
            if (!registerId) throw new Error('no register');
            const minor = parseMajor(opening || '0', biz.currency, locale);
            if (minor === null) throw new Error('bad amount');
            await api.openSession({ registerId, openingCashMinor: minor });
            navigate('/pos', { replace: true });
          }); }}>
            <h2>Open your first shift</h2>
            <p className="muted">Count the cash in the drawer and enter it. Sales can only be rung up while a shift is open.</p>
            <Field label={`Opening cash (${biz.currency})`} hint="Enter 0 if the drawer is empty."><Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} data-autofocus /></Field>
            <div className="row"><Button variant="secondary" onClick={() => setStep(4)}>Back</Button><Button type="submit" loading={busy} disabled={!registerId}>Open shift & start selling</Button><Button variant="ghost" onClick={() => navigate('/', { replace: true })}>Finish later</Button></div>
          </form>
        )}
      </Panel>
    </main>
  );
}

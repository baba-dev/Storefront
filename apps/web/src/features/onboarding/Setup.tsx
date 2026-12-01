import { useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Banner, Button, Field, Input, Panel, Select } from '@storefront/ui';
import { useSession } from '../../state/session';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatMoney, minorDigits, parseMajor } from '../../lib/money';
import { CatalogImportBody, useCatalogImport } from '../merchant/CatalogImport';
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
  
  const [storeF, setStoreF] = useState({ name: '' });
  const [regName, setRegName] = useState('Front counter');
  const [opening, setOpening] = useState('0');
  const [createdStoreId, setCreatedStoreId] = useState<string | null>(null);
  const [createdRegisterId, setCreatedRegisterId] = useState<string | null>(null);

  const storeId = createdStoreId ?? stores.data?.[0]?.id ?? null;
  const registerId = createdRegisterId ?? registers.data?.find((r) => r.storeId === storeId)?.id ?? null;
  const imp = useCatalogImport({ defaultStoreId: storeId });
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
      <div><div className="eyebrow">Let's set up your store</div><h1>Welcome{me ? `, ${me.user.name.split(' ')[0]}` : ''}</h1><p className="muted" style={{ marginTop: 6 }}>Six steps to configure your register. Currency is set at registration; global tax defaults are not yet supported.</p></div>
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
              <Select value={biz.currency} disabled aria-label="Currency (fixed after registration)">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select>
            </Field>
            <Button type="submit" loading={busy} disabled={!biz.name.trim()}>Continue</Button>
          </form>
        )}
        {step === 1 && (
          <div className="stack">
            <h2>Tax configuration</h2>
            <Banner tone="info" title="Per-product tax rates">The current commerce API supports tax rates on individual products and variants. Organization-wide defaults and tax-inclusive pricing are not available yet. No settings will be stored at this step.</Banner>
            <div className="row"><Button variant="secondary" onClick={() => setStep(0)}>Back</Button><Button onClick={() => setStep(2)}>Continue</Button></div>
          </div>
        )}
        {step === 2 && (storeId ? (
          <div className="stack"><h2>Store</h2><Banner tone="success" title="Store ready.">{stores.data?.find((s) => s.id === storeId)?.name ?? 'Your store'} is set up.</Banner><div className="row"><Button variant="secondary" onClick={() => setStep(1)}>Back</Button><Button onClick={() => setStep(3)}>Continue</Button></div></div>
        ) : (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void run(async () => { const s = await api.createStore({ name: storeF.name.trim() }); setCreatedStoreId(s.id); await qc.invalidateQueries({ queryKey: ['stores'] }); await refresh(); }, 3); }}>
            <h2>Your first store</h2>
            <Field label="Store name" error={fe.name} required><Input value={storeF.name} onChange={(e) => setStoreF({ ...storeF, name: e.target.value })} data-autofocus /></Field>
            <Banner tone="info">Store addresses are not yet persisted by the commerce API, so receipts currently display the store name only.</Banner>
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
            <p className="muted">Download our Excel template, upload a WooCommerce Product CSV export, or paste CSV rows below. Nothing is created until you review and confirm.</p>
            <CatalogImportBody compact state={imp} sampleCsv={SAMPLE_CSV} />
            <div className="row">
              <Button variant="secondary" disabled={imp.busy} onClick={() => setStep(3)}>Back</Button>
              {!imp.preview ? (
                <Button loading={imp.busy} disabled={!imp.hasSource} onClick={() => void imp.runPreview()}>
                  Preview import
                </Button>
              ) : (
                <Button
                  loading={imp.busy}
                  disabled={imp.preview.validCount === 0 || imp.preview.errorCount > 0 || !!imp.preview.needsStore}
                  onClick={() => void (async () => {
                    const r = await imp.runCommit();
                    if (!r) return;
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['products'] }),
                      qc.invalidateQueries({ queryKey: ['categories'] }),
                      qc.invalidateQueries({ queryKey: ['inventory'] }),
                    ]);
                    setStep(5);
                  })()}
                >
                  Import {imp.preview.validCount} products
                </Button>
              )}
              <Button variant="ghost" disabled={imp.busy} onClick={() => setStep(5)}>Skip</Button>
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

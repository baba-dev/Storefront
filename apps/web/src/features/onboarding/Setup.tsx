import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button } from '@storefront/ui';
import { useSession } from '../../state/session';
import { deriveStartStep, settingsHref, writeFlag, type StepId } from './progress';
import { WizardShell, type ShellStep } from './WizardShell';
import { BusinessStep } from './steps/BusinessStep';
import { TaxStep } from './steps/TaxStep';
import { ProductsStep } from './steps/ProductsStep';
import { RegisterStep } from './steps/RegisterStep';
import { ReadyStep } from './steps/ReadyStep';
import { ReceiptsStep } from './steps/ReceiptsStep';

const RIBBON: ShellStep[] = [
  { id: 'business', label: 'Business' }, { id: 'tax', label: 'Tax' }, { id: 'products', label: 'Products' }, { id: 'register', label: 'Register' }, { id: 'ready', label: 'Ready' },
];
const ORDER: StepId[] = ['business', 'tax', 'products', 'register', 'ready', 'receipts'];

/** Guided first-run setup. Every step saves through the real API; the resume point is derived from server state. */
export function Setup() {
  const { api, me, refresh, mode } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const org = me?.organization ?? null;
  const store = me?.stores[0] ?? null;
  const registers = useQuery({ queryKey: ['registers'], queryFn: () => api.listRegisters(), enabled: mode === 'live' });
  const register = registers.data?.find((r) => r.storeId === store?.id) ?? registers.data?.[0] ?? null;
  const products = useQuery({ queryKey: ['onboarding', 'products'], queryFn: () => api.listAllProducts(), enabled: mode === 'live' });
  const shift = useQuery({ queryKey: ['onboarding', 'active-shift', register?.id], queryFn: () => api.activeSession(register!.id), enabled: mode === 'live' && !!register });
  const [step, setStep] = useState<StepId | null>(null);

  const settled = !registers.isPending && !products.isPending && (!register || !shift.isPending);
  useEffect(() => {
    if (step === null && settled) setStep(deriveStartStep({ hasProducts: (products.data?.length ?? 0) > 0, hasActiveShift: !!shift.data }));
  }, [step, settled, products.data, shift.data]);

  if (mode === 'demo') return <Navigate to="/pos" replace />;
  const skipAll = () => { if (org) writeFlag(org.id, 'skipped'); navigate('/', { replace: true }); };
  // Never a dead end: when something setup needs is missing, say what and offer the way out.
  const stuck = (title: string) => (
    <main className="ob-wrap" id="main"><div className="ob-card">
      <Banner tone="danger" title={title}>Add it in <Link to={settingsHref('stores')}>Settings → Stores & registers</Link>, or skip setup for now.</Banner>
      <div className="row"><Button variant="secondary" onClick={() => window.location.reload()}>Reload</Button><Button variant="ghost" onClick={skipAll}>Skip setup</Button></div>
    </div></main>
  );
  if (!org || !store) return stuck("We couldn't find your store.");
  if (settled && !register) return stuck("We couldn't find a register for your store.");
  if (step === null || !register) {
    if (registers.isError || products.isError) return <main className="ob-wrap" id="main"><div className="ob-card"><Banner tone="danger" title="Setup couldn't load.">Check your connection and reload.</Banner><div className="row"><Button onClick={() => window.location.reload()}>Reload</Button><Button variant="ghost" onClick={skipAll}>Skip setup</Button></div></div></main>;
    return <main className="ob-wrap" id="main"><span role="status">Loading setup…</span></main>;
  }

  const finish = async (to: string) => { writeFlag(org.id, 'finished'); await refresh(); navigate(to, { replace: true }); };
  const current = step === 'receipts' ? 'ready' : step;
  const doneIds = ORDER.slice(0, ORDER.indexOf(current)) as StepId[];
  const invalidate = () => Promise.all([qc.invalidateQueries({ queryKey: ['products'] }), qc.invalidateQueries({ queryKey: ['categories'] }), qc.invalidateQueries({ queryKey: ['inventory'] }), qc.invalidateQueries({ queryKey: ['onboarding'] })]);
  const first = (me?.user.name ?? '').split(' ')[0];

  return (
    <WizardShell steps={RIBBON} current={current} doneIds={doneIds} emailVerified={!!me?.user.emailVerified} email={me?.user.email ?? ''} onSkipAll={skipAll}>
      {step === 'business' ? <><p className="muted">Welcome{first ? `, ${first}` : ''}. Four quick steps and you're ringing sales.</p><BusinessStep api={api} organization={org} store={store} onDone={() => { void refresh(); setStep('tax'); }} /></> : null}
      {step === 'tax' ? <TaxStep api={api} organization={org} onBack={() => setStep('business')} onDone={() => { void refresh(); setStep('products'); }} /> : null}
      {step === 'products' ? <ProductsStep api={api} currency={org.currency} locale={org.locale} storeId={store.id} hasProducts={(products.data?.length ?? 0) > 0} onBack={() => setStep('tax')} onChanged={() => void invalidate()} onDone={() => setStep('register')} /> : null}
      {step === 'register' ? <RegisterStep api={api} register={register} currency={org.currency} locale={org.locale} onBack={() => setStep('products')} onOpened={() => { void qc.invalidateQueries({ queryKey: ['onboarding'] }); setStep('ready'); }} /> : null}
      {step === 'ready' ? <ReadyStep onSell={() => void finish('/pos')} onPolish={() => setStep('receipts')} /> : null}
      {step === 'receipts' ? <ReceiptsStep api={api} organization={org} stores={me?.stores ?? []} onChanged={refresh} onFinish={() => void finish('/')} /> : null}
    </WizardShell>
  );
}

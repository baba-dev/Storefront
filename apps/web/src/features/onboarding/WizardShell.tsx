import { CounterArt, type RetailObject } from '../../components/PageHead';
import type { ReactNode } from 'react';
import { Check, MailCheck } from 'lucide-react';
import { Button } from '@storefront/ui';
import { Brand } from '../auth/Auth';
import type { StepId } from './progress';

const stepArt: Record<StepId, RetailObject> = {
  business: 'store', tax: 'chart', products: 'bags', register: 'scanner', ready: 'basket', receipts: 'printer',
};

export type ShellStep = { id: StepId; label: string };

/** Full-screen Warm Minimal canvas for onboarding: progress ribbon, quiet verify chip, one centered card. */
export function WizardShell({ steps, current, doneIds, emailVerified, email, onSkipAll, children }: {
  steps: ShellStep[]; current: StepId; doneIds: StepId[]; emailVerified: boolean; email: string; onSkipAll: () => void; children: ReactNode;
}) {
  return (
    <main className="ob-wrap" id="main">
      <header className="ob-head">
        <Brand />
        <div className="ob-head-actions">
          {!emailVerified ? <span className="ob-chip"><MailCheck size={14} aria-hidden /> Verify {email} when you can</span> : null}
          <Button variant="ghost" size="sm" onClick={onSkipAll}>Skip setup</Button>
        </div>
      </header>
      <ol className="ob-ribbon" aria-label="Setup progress">
        {steps.map((s, i) => {
          const done = doneIds.includes(s.id);
          return (
            <li key={s.id} aria-current={s.id === current ? 'step' : undefined} data-done={done ? 'true' : undefined}>
              {done ? <Check size={14} aria-hidden /> : <span aria-hidden>{i + 1}</span>}
              <span>{s.label}</span>
            </li>
          );
        })}
      </ol>
      <div className="ob-card" key={current}>
        <CounterArt item={stepArt[current]} />
        {children}
      </div>
    </main>
  );
}

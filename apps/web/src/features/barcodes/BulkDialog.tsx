import { useRef, useState } from 'react';
import { Banner, Button, Dialog, useAnnounce } from '@storefront/ui';
import { StorefrontApiError } from '../../lib/api';
import { useSession } from '../../state/session';
import { runBulkGenerate, summarise, type BulkOutcome, type BulkProgress } from './bulk';

const REASON = { inactive: 'is archived', not_found: 'was not found', failed: 'could not be generated' } as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Phase = { kind: 'confirm' } | { kind: 'running'; progress: BulkProgress | null; stopping: boolean } | { kind: 'done'; outcome: BulkOutcome } | { kind: 'unsupported' };

/** Confirm → run in chunks of 100 (Cancel stops after the current chunk) → plain summary. Nothing here ever changes an existing code. */
export function BulkDialog({ targets, names, onClose, onProgress, onFinished, onUnsupported, onPrint }: {
  targets: string[]; names: ReadonlyMap<string, string>; onClose(): void; onProgress(p: BulkProgress | null): void;
  onFinished(): void; onUnsupported(): void; onPrint(variantIds: string[]): void;
}) {
  const { api } = useSession();
  const announce = useAnnounce();
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const [pending, setPending] = useState(targets);
  const earlier = useRef<BulkOutcome['results']>([]);
  const abort = useRef<AbortController | null>(null);
  const milestone = useRef(0);

  const run = async () => {
    const ctl = new AbortController(); abort.current = ctl; milestone.current = 0;
    setPhase({ kind: 'running', progress: null, stopping: false });
    announce(`Generating store codes for ${plural(pending.length, 'variant', 'variants')}.`);
    const outcome = await runBulkGenerate(pending, (ids) => api.generateVariantBarcodes(ids), {
      signal: ctl.signal,
      onProgress: (p) => {
        onProgress(p); setPhase({ kind: 'running', progress: p, stopping: ctl.signal.aborted });
        const quarter = Math.floor((p.done / p.total) * 4);
        if (quarter > milestone.current && p.done < p.total) { milestone.current = quarter; announce(`${quarter * 25} percent done.`); }
      },
    });
    onProgress(null);
    if (outcome.stopped === 'error' && outcome.results.length === 0 && outcome.error instanceof StorefrontApiError && outcome.error.code === 'UNSUPPORTED_FEATURE') {
      onUnsupported(); setPhase({ kind: 'unsupported' }); return;
    }
    const merged: BulkOutcome = { ...outcome, results: [...earlier.current, ...outcome.results] };
    earlier.current = merged.results; setPending(outcome.notAttempted);
    setPhase({ kind: 'done', outcome: merged }); onFinished();
    const s = summarise(merged);
    announce(`Done. ${plural(s.generated, 'store code', 'store codes')} generated.`);
  };

  const body = (() => {
    if (phase.kind === 'confirm') return <p>Each variant gets a new store code (Code 128). Variants that already have a code are never changed. You can cancel at any time; codes already made stay.</p>;
    if (phase.kind === 'unsupported') return <Banner tone="warn" title="Bulk generation needs a server update">You can still generate codes one at a time from the list.</Banner>;
    if (phase.kind === 'running') {
      const p = phase.progress;
      return <div className="stack" role="status"><p><strong>{p ? `${p.done} of ${p.total}` : 'Starting…'}</strong> variants done{p ? `, ${plural(p.generated, 'code', 'codes')} made` : ''}.</p>{phase.stopping ? <p className="muted">Stopping after this batch…</p> : null}</div>;
    }
    const s = summarise(phase.outcome);
    return (
      <div className="stack">
        <p role="status"><strong>{plural(s.generated, 'store code', 'store codes')} generated.</strong>{s.alreadyHad ? ` ${plural(s.alreadyHad, 'variant already had', 'variants already had')} a code and was left alone.` : ''}</p>
        {phase.outcome.stopped !== 'complete' ? <Banner tone="warn" title={phase.outcome.stopped === 'cancelled' ? 'Cancelled' : 'Stopped before the end'}>{plural(s.notAttempted, 'variant was', 'variants were')} not attempted. Continue to finish the rest; nothing already done is repeated.</Banner> : null}
        {s.problems.length ? <Banner tone="danger" title={`${s.problems.length} need${s.problems.length === 1 ? 's' : ''} attention`}><ul>{s.problems.map((p) => <li key={p.variantId}>{names.get(p.variantId) ?? 'A variant'} {REASON[p.status as keyof typeof REASON] ?? 'was skipped'}.</li>)}</ul></Banner> : null}
      </div>
    );
  })();

  const generated = phase.kind === 'done' ? phase.outcome.results.filter((r) => r.status === 'generated').map((r) => r.variantId) : [];
  const footer = phase.kind === 'confirm' ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void run()}>Generate</Button></>
    : phase.kind === 'running' ? <Button variant="secondary" disabled={phase.stopping} onClick={() => { abort.current?.abort(); setPhase({ ...phase, stopping: true }); }}>{phase.stopping ? 'Stopping…' : 'Cancel'}</Button>
    : phase.kind === 'unsupported' ? <Button onClick={onClose}>Close</Button>
    : <>
      <Button variant="secondary" onClick={onClose}>Close</Button>
      {phase.outcome.stopped !== 'complete' && pending.length ? <Button variant="secondary" onClick={() => void run()}>Continue</Button> : null}
      {generated.length ? <Button onClick={() => onPrint(generated)}>{`Print labels for these ${generated.length}`}</Button> : null}
    </>;
  return <Dialog open onClose={onClose} dismissible={phase.kind !== 'running'} title={`Generate store codes for ${plural(targets.length, 'variant', 'variants')}?`} footer={footer}>{body}</Dialog>;
}

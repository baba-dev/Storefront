import { useEffect, useRef, useState } from 'react';
import { Banner, Button, Dialog, useAnnounce } from '@storefront/ui';
import { StorefrontApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { useSession } from '../../state/session';
import { runBulkGenerate, summarise, type BulkOutcome, type BulkProgress } from './bulk';

const REASON = { inactive: 'is archived', not_found: 'was not found', failed: 'could not be generated' } as const;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const PRINT_BATCH = 200;

type Phase = { kind: 'confirm' } | { kind: 'running'; progress: BulkProgress | null; stopping: boolean } | { kind: 'done'; outcome: BulkOutcome } | { kind: 'unsupported' };
/** A stopped run can be continued unless the server refused it outright (signed out, no permission, bad request). */
const retryable = (e: unknown) => !(e instanceof StorefrontApiError) || e.status === 0 || e.status === 429 || e.status >= 500;

/** Confirm → run in chunks of 100 (Cancel stops after the current chunk) → plain summary. Nothing here ever changes an existing code. */
export function BulkDialog({ targets, names, onClose, onProgress, onFinished, onUnsupported, onPrint }: {
  targets: string[]; names: ReadonlyMap<string, string>; onClose(): void; onProgress(p: BulkProgress | null): void;
  onFinished(): void; onUnsupported(): void; onPrint(variantIds: string[], rest: string[]): void;
}) {
  const { api } = useSession();
  const announce = useAnnounce();
  const [phase, setPhase] = useState<Phase>({ kind: 'confirm' });
  const [pending, setPending] = useState(targets);
  const total = useRef(targets.length);
  const earlier = useRef<BulkOutcome['results']>([]);
  const abort = useRef<AbortController | null>(null);
  const milestone = useRef(0);
  const alive = useRef(true);
  const body = useRef<HTMLDivElement>(null);

  // Leaving the page stops the run after the batch in flight; nothing is reported to a page that is gone.
  useEffect(() => { alive.current = true; return () => { alive.current = false; abort.current?.abort(); }; }, []);
  // The button that was pressed disappears with each step, so move focus to the new step to keep Escape and Tab working.
  useEffect(() => { if (phase.kind !== 'confirm') body.current?.focus(); }, [phase.kind]);

  const run = async () => {
    const ctl = new AbortController(); abort.current = ctl; milestone.current = 0;
    setPhase({ kind: 'running', progress: null, stopping: false });
    announce(`Generating store codes for ${plural(pending.length, 'variant', 'variants')}.`);
    const outcome = await runBulkGenerate(pending, (ids) => api.generateVariantBarcodes(ids), {
      signal: ctl.signal,
      onProgress: (p) => {
        if (!alive.current) return;
        onProgress(p); setPhase({ kind: 'running', progress: p, stopping: ctl.signal.aborted });
        const quarter = Math.floor((p.done / p.total) * 4);
        if (quarter > milestone.current && p.done < p.total) { milestone.current = quarter; announce(`${quarter * 25} percent done.`); }
      },
    });
    onFinished();
    if (!alive.current) return;
    onProgress(null);
    if (outcome.stopped === 'error' && outcome.results.length === 0 && outcome.error instanceof StorefrontApiError && outcome.error.code === 'UNSUPPORTED_FEATURE') {
      onUnsupported(); setPhase({ kind: 'unsupported' }); return;
    }
    const merged: BulkOutcome = { ...outcome, results: [...earlier.current, ...outcome.results] };
    earlier.current = merged.results; setPending(outcome.notAttempted);
    setPhase({ kind: 'done', outcome: merged });
    const s = summarise(merged);
    announce(merged.stopped === 'complete' ? `Done. ${plural(s.generated, 'store code', 'store codes')} generated.`
      : `${merged.stopped === 'cancelled' ? 'Cancelled' : 'Stopped'}. ${plural(s.generated, 'store code', 'store codes')} generated so far.`);
  };

  const content = (() => {
    if (phase.kind === 'confirm') return <p>Each variant gets a new store code (Code 128). Variants that already have a code are never changed. You can cancel at any time; codes already made stay.</p>;
    if (phase.kind === 'unsupported') return <Banner tone="warn" title="Bulk generation needs a server update">You can still generate codes one at a time from the list.</Banner>;
    if (phase.kind === 'running') {
      const p = phase.progress;
      return <div className="stack"><p><strong>{p ? `${p.done} of ${p.total}` : 'Starting…'}</strong> variants done{p ? `, ${plural(p.generated, 'code', 'codes')} made` : ''}.</p>{phase.stopping ? <p className="muted">Stopping after this batch…</p> : null}</div>;
    }
    const s = summarise(phase.outcome);
    return (
      <div className="stack">
        <p role="status"><strong>{plural(s.generated, 'store code', 'store codes')} generated.</strong>{s.alreadyHad ? ` ${plural(s.alreadyHad, 'variant already had', 'variants already had')} a code and was left alone.` : ''}</p>
        {phase.outcome.stopped !== 'complete' ? (
          <Banner tone="warn" title={phase.outcome.stopped === 'cancelled' ? 'Cancelled' : 'Stopped before the end'}>
            {phase.outcome.stopped === 'error' ? `${describeError(phase.outcome.error).message} ` : ''}
            {plural(s.notAttempted, 'variant was', 'variants were')} not attempted.{retryable(phase.outcome.error) ? ' Continue to finish the rest; nothing already done is repeated.' : ''}
          </Banner>
        ) : null}
        {s.problems.length ? <Banner tone="danger" title={`${s.problems.length} need${s.problems.length === 1 ? 's' : ''} attention`}><ul>{s.problems.map((p) => <li key={p.variantId}>{names.get(p.variantId) ?? 'A variant'} {REASON[p.status as keyof typeof REASON] ?? 'was skipped'}.</li>)}</ul></Banner> : null}
      </div>
    );
  })();

  const generated = phase.kind === 'done' ? phase.outcome.results.filter((r) => r.status === 'generated').map((r) => r.variantId) : [];
  const batches = Array.from({ length: Math.ceil(generated.length / PRINT_BATCH) }, (_, i) => generated.slice(i * PRINT_BATCH, (i + 1) * PRINT_BATCH));
  const canContinue = phase.kind === 'done' && phase.outcome.stopped !== 'complete' && pending.length > 0 && retryable(phase.outcome.error);
  const footer = phase.kind === 'confirm' ? <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void run()}>Generate</Button></>
    : phase.kind === 'running' ? <Button variant="secondary" disabled={phase.stopping} onClick={() => { abort.current?.abort(); setPhase({ ...phase, stopping: true }); }}>{phase.stopping ? 'Stopping…' : 'Cancel'}</Button>
    : phase.kind === 'unsupported' ? <Button onClick={onClose}>Close</Button>
    : <>
      <Button variant="secondary" onClick={onClose}>Close</Button>
      {canContinue ? <Button variant="secondary" onClick={() => void run()}>Continue</Button> : null}
      {batches.length === 1 ? <Button onClick={() => onPrint(batches[0]!, [])}>{`Print labels for these ${generated.length}`}</Button>
        : batches.map((b, i) => <Button key={i} onClick={() => onPrint(b, generated.filter((id) => !b.includes(id)))}>{`Print labels ${i * PRINT_BATCH + 1}–${i * PRINT_BATCH + b.length}`}</Button>)}
    </>;
  const title = phase.kind === 'done' ? 'Store codes' : `Generate store codes for ${plural(total.current, 'variant', 'variants')}?`;
  return <Dialog open onClose={onClose} dismissible={phase.kind !== 'running'} title={title} footer={footer}><div ref={body} tabIndex={-1} style={{ outline: 'none' }}>{content}</div></Dialog>;
}

import { useState } from 'react';
import { describeError, type FriendlyError } from '../../../lib/errors';

/** Shared save state for a wizard step: busy flag, friendly error, and a runner that only continues on success. */
export function useStepRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FriendlyError | null>(null);
  const run = async (save: () => Promise<void>, after?: () => void) => {
    setBusy(true); setError(null);
    try { await save(); } catch (e) { setError(describeError(e)); setBusy(false); return; }
    setBusy(false); after?.();
  };
  return { busy, error, fieldErrors: error?.fieldErrors ?? {}, run };
}

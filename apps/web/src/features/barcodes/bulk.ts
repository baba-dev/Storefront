import type { BulkBarcodeResult } from '../../api';

export const BULK_CHUNK = 100;
export type BulkProgress = { done: number; total: number; generated: number };
export type BulkOutcome = { results: BulkBarcodeResult[]; notAttempted: string[]; stopped: 'complete' | 'cancelled' | 'error'; error?: unknown };

/**
 * Generates store codes in sequential chunks. Never retries on its own: a thrown chunk stops the run with everything
 * so far kept. Because the server never changes a variant that has a code, running it again only does what is left.
 */
export async function runBulkGenerate(
  ids: readonly string[],
  generate: (ids: string[]) => Promise<BulkBarcodeResult[]>,
  opts: { signal?: AbortSignal; onProgress?(p: BulkProgress): void; chunkSize?: number } = {},
): Promise<BulkOutcome> {
  const all = [...new Set(ids)];
  const size = Math.max(1, opts.chunkSize ?? BULK_CHUNK);
  const results: BulkBarcodeResult[] = [];
  let generated = 0;
  for (let at = 0; at < all.length; at += size) {
    if (opts.signal?.aborted) return { results, notAttempted: all.slice(at), stopped: 'cancelled' };
    const chunk = all.slice(at, at + size);
    let got: BulkBarcodeResult[];
    try {
      got = await generate(chunk);
      if (!Array.isArray(got)) throw new Error('The server sent a reply this page cannot read.');
    }
    catch (error) { return { results, notAttempted: all.slice(at), stopped: 'error', error }; }
    const byId = new Map(got.map((r) => [r.variantId, r]));
    for (const variantId of chunk) {
      const r = byId.get(variantId) ?? { variantId, status: 'failed' as const };
      if (r.status === 'generated') generated++;
      results.push(r);
    }
    opts.onProgress?.({ done: at + chunk.length, total: all.length, generated });
  }
  return { results, notAttempted: [], stopped: 'complete' };
}

export function summarise(o: BulkOutcome): { generated: number; alreadyHad: number; problems: { variantId: string; status: BulkBarcodeResult['status'] }[]; notAttempted: number } {
  return {
    generated: o.results.filter((r) => r.status === 'generated').length,
    alreadyHad: o.results.filter((r) => r.status === 'already_has_code').length,
    problems: o.results.filter((r) => r.status !== 'generated' && r.status !== 'already_has_code').map(({ variantId, status }) => ({ variantId, status })),
    notAttempted: o.notAttempted.length,
  };
}

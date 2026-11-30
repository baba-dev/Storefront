import { StorefrontApiError } from '../lib/api';
import { describeError, type FriendlyError } from '../lib/errors';
import type { Api, CheckoutBody, Receipt } from '../api';
import { deletePendingSale, listPendingSales, putPendingSale, updatePendingSale, type PendingSaleRecord, type Scope } from '../lib/offline-db';

/** Display-only snapshot stored beside the request so the UI can describe an unsynced sale. */
export type SaleSummary = { estimatedTotalMinor: number; currency: string; itemCount: number; lines: { name: string; quantity: number }[]; method: CheckoutBody['tender']['method']; createdLabel: string };

export type SubmitResult =
  | { kind: 'confirmed'; receipt: Receipt }
  /** Request was sent but the outcome is unknown (network drop / 5xx). The sale is saved and MUST be retried with the same key. */
  | { kind: 'unconfirmed'; pendingKey: string; error: FriendlyError }
  /** Saved offline as a provisional cash sale. NOT recorded by the server. */
  | { kind: 'provisional'; pendingKey: string }
  /** Definitively rejected by the server; nothing was recorded. */
  | { kind: 'rejected'; error: FriendlyError };

/** Statuses where the server may or may not have committed the sale. */
export const isOutcomeUnknown = (e: unknown): boolean => e instanceof StorefrontApiError && (e.status === 0 || e.status >= 500 || e.status === 408);

export async function submitCheckout(args: {
  api: Api; scope: Required<Scope>; body: CheckoutBody; summary: SaleSummary; online: boolean; provisionalEnabled: boolean;
}): Promise<SubmitResult> {
  const { api, scope, body, summary, online, provisionalEnabled } = args;
  const offlineError = describeError(new StorefrontApiError('NETWORK_UNAVAILABLE', 'offline', 0));

  if (!online) {
    if (provisionalEnabled && body.tender.method === 'cash') {
      const rec = await putPendingSale(scope, { idempotencyKey: body.idempotencyKey, body, summary, status: 'provisional' });
      return { kind: 'provisional', pendingKey: rec.key };
    }
    return { kind: 'rejected', error: offlineError };
  }
  try {
    return { kind: 'confirmed', receipt: await api.checkout(body) };
  } catch (error) {
    if (isOutcomeUnknown(error)) {
      const rec = await putPendingSale(scope, { idempotencyKey: body.idempotencyKey, body, summary, status: 'unconfirmed' });
      return { kind: 'unconfirmed', pendingKey: rec.key, error: describeError(error) };
    }
    return { kind: 'rejected', error: describeError(error) };
  }
}

export type RetryResult = { key: string; outcome: 'confirmed'; receipt: Receipt } | { key: string; outcome: 'still_pending'; error: FriendlyError } | { key: string; outcome: 'conflict'; error: FriendlyError };

/** Replays a saved sale using its ORIGINAL idempotency key, so a sale the server already recorded is returned, not duplicated. */
export async function retryPendingSale(api: Api, rec: PendingSaleRecord): Promise<RetryResult> {
  await updatePendingSale(rec.key, { status: 'syncing', attempts: rec.attempts + 1 });
  const wasProvisional = rec.status === 'provisional';
  try {
    const receipt = await api.checkout(JSON.parse(rec.bodyJson) as CheckoutBody);
    await deletePendingSale(rec.key);
    return { key: rec.key, outcome: 'confirmed', receipt };
  } catch (error) {
    const friendly = describeError(error);
    if (isOutcomeUnknown(error) || (error instanceof StorefrontApiError && error.status === 429)) {
      await updatePendingSale(rec.key, { status: wasProvisional ? 'provisional' : 'unconfirmed', errorCode: friendly.code, errorMessage: friendly.message });
      return { key: rec.key, outcome: 'still_pending', error: friendly };
    }
    if (friendly.kind === 'auth') {
      await updatePendingSale(rec.key, { status: wasProvisional ? 'provisional' : 'unconfirmed', errorCode: friendly.code, errorMessage: friendly.message });
      return { key: rec.key, outcome: 'still_pending', error: friendly };
    }
    await updatePendingSale(rec.key, { status: 'conflict', errorCode: friendly.code, errorMessage: friendly.message });
    return { key: rec.key, outcome: 'conflict', error: friendly };
  }
}

/** Sequentially replays everything not already in conflict. Stops at the first connectivity failure. */
export async function syncAllPending(api: Api, accountId: string): Promise<RetryResult[]> {
  const rows = (await listPendingSales(accountId)).filter((r) => r.status === 'provisional' || r.status === 'unconfirmed');
  const results: RetryResult[] = [];
  for (const row of rows) {
    const res = await retryPendingSale(api, row);
    results.push(res);
    if (res.outcome === 'still_pending') break;
  }
  return results;
}

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../lib/api';
import { offlineDB, listPendingSales, purgeOfflineAccount, type Scope } from '../lib/offline-db';
import { retryPendingSale, submitCheckout, syncAllPending, type SaleSummary } from './sales-queue';
import type { Api, CheckoutBody, Receipt } from '../api';

const scope: Required<Scope> = { accountId: 'a1', organizationId: 'o1', storeId: 's1', registerId: 'r1' };
const summary: SaleSummary = { estimatedTotalMinor: 1000, currency: 'INR', itemCount: 1, lines: [{ name: 'Mug', quantity: 1 }], method: 'cash', createdLabel: 'now' };
const body = (key = 'k1', method: CheckoutBody['tender']['method'] = 'cash'): CheckoutBody => ({ registerSessionId: 'sess', idempotencyKey: key, lines: [{ variantId: 'v', quantity: 1 }], tender: { method, amountMinor: 1000 } });
const receipt = { order: { id: 'o' } } as unknown as Receipt;
const apiWith = (checkout: Api['checkout']) => ({ mode: 'live', checkout } as unknown as Api);

beforeEach(async () => { await offlineDB.pendingSales.clear(); });

describe('submitCheckout', () => {
  it('returns confirmed only after the server responds', async () => {
    const res = await submitCheckout({ api: apiWith(async () => receipt), scope, body: body(), summary, online: true, provisionalEnabled: true });
    expect(res.kind).toBe('confirmed');
    expect(await listPendingSales('a1')).toHaveLength(0);
  });
  it('NEVER reports success when the outcome is unknown; saves the attempt under the same idempotency key', async () => {
    const res = await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('NETWORK_UNAVAILABLE', 'x', 0); }), scope, body: body('k-net'), summary, online: true, provisionalEnabled: false });
    expect(res.kind).toBe('unconfirmed');
    const rows = await listPendingSales('a1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ idempotencyKey: 'k-net', status: 'unconfirmed' });
  });
  it('treats 5xx as unknown but 409/422/403 as definitive rejections', async () => {
    const five = await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('X', 'x', 503); }), scope, body: body('k5'), summary, online: true, provisionalEnabled: false });
    expect(five.kind).toBe('unconfirmed');
    for (const status of [409, 422, 403]) {
      const res = await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('STOCK_CONFLICT', 'x', status); }), scope, body: body(`k${status}`), summary, online: true, provisionalEnabled: false });
      expect(res.kind).toBe('rejected');
    }
    expect(await listPendingSales('a1')).toHaveLength(1);
  });
  it('queues provisional cash sales offline only when the feature is enabled', async () => {
    const checkout = vi.fn();
    const off = await submitCheckout({ api: apiWith(checkout), scope, body: body('k-off'), summary, online: false, provisionalEnabled: false });
    expect(off.kind).toBe('rejected');
    const prov = await submitCheckout({ api: apiWith(checkout), scope, body: body('k-prov'), summary, online: false, provisionalEnabled: true });
    expect(prov.kind).toBe('provisional');
    const card = await submitCheckout({ api: apiWith(checkout), scope, body: body('k-card', 'external_card'), summary, online: false, provisionalEnabled: true });
    expect(card.kind).toBe('rejected');
    expect(checkout).not.toHaveBeenCalled();
    expect((await listPendingSales('a1')).map((r) => r.status)).toEqual(['provisional']);
  });
});

describe('replay', () => {
  it('replays with the original key and removes the row on server confirmation', async () => {
    const seen: string[] = [];
    await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), scope, body: body('k-r'), summary, online: true, provisionalEnabled: false });
    const [row] = await listPendingSales('a1');
    const res = await retryPendingSale(apiWith(async (b) => { seen.push(b.idempotencyKey); return receipt; }), row!);
    expect(res.outcome).toBe('confirmed');
    expect(seen).toEqual(['k-r']);
    expect(await listPendingSales('a1')).toHaveLength(0);
  });
  it('keeps pending on connectivity failure and marks conflicts on definitive rejection', async () => {
    await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), scope, body: body('k-a'), summary, online: true, provisionalEnabled: false });
    let [row] = await listPendingSales('a1');
    expect((await retryPendingSale(apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), row!)).outcome).toBe('still_pending');
    [row] = await listPendingSales('a1');
    expect(row!.status).toBe('unconfirmed');
    expect(row!.attempts).toBe(1);
    const res = await retryPendingSale(apiWith(async () => { throw new StorefrontApiError('STOCK_CONFLICT', 'gone', 409); }), row!);
    expect(res.outcome).toBe('conflict');
    [row] = await listPendingSales('a1');
    expect(row).toMatchObject({ status: 'conflict', errorCode: 'STOCK_CONFLICT' });
  });
  it('syncAll stops at the first connectivity failure and skips conflicts', async () => {
    for (const k of ['k1', 'k2', 'k3']) await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), scope, body: body(k), summary, online: true, provisionalEnabled: false });
    const calls: string[] = [];
    const results = await syncAllPending(apiWith(async (b) => { calls.push(b.idempotencyKey); if (b.idempotencyKey === 'k2') throw new StorefrontApiError('N', 'x', 0); return receipt; }), 'a1');
    expect(calls).toEqual(['k1', 'k2']);
    expect(results.map((r) => r.outcome)).toEqual(['confirmed', 'still_pending']);
    expect(await listPendingSales('a1')).toHaveLength(2);
  });
});

describe('tenant isolation of local data', () => {
  it('purges only the given account', async () => {
    await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), scope, body: body('mine'), summary, online: true, provisionalEnabled: false });
    await submitCheckout({ api: apiWith(async () => { throw new StorefrontApiError('N', 'x', 0); }), scope: { ...scope, accountId: 'other' }, body: body('theirs'), summary, online: true, provisionalEnabled: false });
    await purgeOfflineAccount('a1');
    expect(await listPendingSales('a1')).toHaveLength(0);
    expect(await listPendingSales('other')).toHaveLength(1);
  });
});

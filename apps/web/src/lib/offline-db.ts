import Dexie, { liveQuery, type Table } from 'dexie';
import { useEffect, useState } from 'react';

/**
 * Offline storage. NOT a payment/order authority.
 *
 * - Every record is namespaced by account + organization + store (+ register). Demo mode uses the reserved
 *   account id "demo" so demo rows can never be read by, or leak into, a real merchant session.
 * - Authenticated API responses are NOT cached here except the catalog needed to keep selling read-only.
 * - Unsynced sales are never claimed to be synchronized: they carry an explicit status until the server accepts them.
 * - Everything for an account is purged on logout (after the user resolves unsynced sales).
 */
export type Scope = { accountId: string; organizationId: string; storeId: string; registerId?: string };

export type CatalogCacheRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  variantId: string; name: string; barcode?: string; priceMinor: number;
  currency: string; updatedAt: number;
  /** Extra denormalised fields used to rebuild the sellable list offline. */
  imageUrl?: string | null; sku?: string; productName?: string; variantName?: string; categoryId?: string | null; taxRateBps?: number; taxMode?:'exclusive'|'inclusive'; trackStock?: boolean;
};
export type CartDraftRecord = {
  key: string; accountId: string; organizationId: string; storeId: string;
  registerId: string; dataJson: string; updatedAt: number;
  kind?: 'current' | 'held' | 'session' | 'cache' | 'me'; label?: string;
};
export type PendingSaleStatus = 'unconfirmed' | 'provisional' | 'syncing' | 'conflict';
export type PendingSaleRecord = {
  key: string; accountId: string; organizationId: string; storeId: string; registerId: string;
  idempotencyKey: string; bodyJson: string; /** display snapshot only */ summaryJson: string;
  status: PendingSaleStatus; errorCode?: string; errorMessage?: string; attempts: number; createdAt: number; updatedAt: number;
};

class StorefrontOfflineDB extends Dexie {
  catalog!: Table<CatalogCacheRecord, string>;
  drafts!: Table<CartDraftRecord, string>;
  pendingSales!: Table<PendingSaleRecord, string>;
  constructor() {
    super('storefront-offline');
    this.version(1).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId',
    });
    this.version(2).stores({
      catalog: 'key, accountId, organizationId, storeId, variantId, barcode',
      drafts: 'key, accountId, organizationId, storeId, registerId, kind',
      pendingSales: 'key, accountId, organizationId, storeId, registerId, status, createdAt',
    });
  }
}
export const offlineDB = new StorefrontOfflineDB();

export const DEMO_ACCOUNT_ID = 'demo';
const base = (s: Scope) => `${s.accountId}:${s.organizationId}:${s.storeId}`;

/** Tiny reactive query hook over Dexie liveQuery (keeps the dependency list small). */
export function useLiveQuery<T>(query: () => Promise<T>, deps: readonly unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({ next: setValue, error: () => undefined });
    return () => sub.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

/* ---------- catalog cache (read-only selling when offline) ---------- */
export async function replaceCatalogCache(scope: Scope, rows: Omit<CatalogCacheRecord, 'key' | 'accountId' | 'organizationId' | 'storeId' | 'updatedAt'>[]): Promise<void> {
  const now = Date.now();
  await offlineDB.transaction('rw', offlineDB.catalog, async () => {
    await offlineDB.catalog.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId }).delete();
    await offlineDB.catalog.bulkPut(rows.map((r) => ({ ...r, key: `${base(scope)}:${r.variantId}`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, updatedAt: now })));
  });
}
export async function readCatalogCache(scope: Scope): Promise<{ rows: CatalogCacheRecord[]; updatedAt: number | null }> {
  const rows = await offlineDB.catalog.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId }).toArray();
  return { rows, updatedAt: rows.reduce<number | null>((m, r) => (m === null || r.updatedAt > m ? r.updatedAt : m), null) };
}

/* ---------- cart drafts + held carts ---------- */
const currentKey = (s: Scope) => `${base(s)}:${s.registerId}:current`;
export async function saveCurrentCart(scope: Scope, data: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: currentKey(scope), accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'current' });
}
export async function loadCurrentCart<T>(scope: Scope): Promise<T | null> {
  if (!scope.registerId) return null;
  const row = await offlineDB.drafts.get(currentKey(scope));
  if (!row) return null;
  try { return JSON.parse(row.dataJson) as T; } catch { return null; }
}
export async function deleteCurrentCart(scope: Scope): Promise<void> { if (scope.registerId) await offlineDB.drafts.delete(currentKey(scope)); }
export async function holdCart(scope: Scope, id: string, label: string, data: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: `${base(scope)}:${scope.registerId}:held:${id}`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'held', label });
}
export async function listHeldCarts(scope: Scope): Promise<CartDraftRecord[]> {
  if (!scope.registerId) return [];
  const rows = await offlineDB.drafts.where({ accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId }).toArray();
  return rows.filter((r) => r.kind === 'held').sort((a, b) => b.updatedAt - a.updatedAt);
}
export const deleteHeldCart = (key: string): Promise<void> => offlineDB.drafts.delete(key);

/* ---------- unsynced sales ---------- */
export async function putPendingSale(scope: Required<Scope>, input: { idempotencyKey: string; body: unknown; summary: unknown; status: PendingSaleStatus }): Promise<PendingSaleRecord> {
  const now = Date.now();
  const rec: PendingSaleRecord = {
    key: `${base(scope)}:${input.idempotencyKey}`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId,
    idempotencyKey: input.idempotencyKey, bodyJson: JSON.stringify(input.body), summaryJson: JSON.stringify(input.summary), status: input.status, attempts: 0, createdAt: now, updatedAt: now,
  };
  await offlineDB.pendingSales.put(rec);
  return rec;
}
export const updatePendingSale = (key: string, patch: Partial<PendingSaleRecord>) => offlineDB.pendingSales.update(key, { ...patch, updatedAt: Date.now() });
export const deletePendingSale = (key: string) => offlineDB.pendingSales.delete(key);
export const listPendingSales = (accountId: string): Promise<PendingSaleRecord[]> => offlineDB.pendingSales.where('accountId').equals(accountId).sortBy('createdAt');

/* ---------- purge ---------- */
export async function purgeOfflineAccount(accountId: string): Promise<void> {
  await offlineDB.transaction('rw', offlineDB.catalog, offlineDB.drafts, offlineDB.pendingSales, async () => {
    await offlineDB.catalog.where('accountId').equals(accountId).delete();
    await offlineDB.drafts.where('accountId').equals(accountId).delete();
    await offlineDB.pendingSales.where('accountId').equals(accountId).delete();
  });
}
/** Purge all local merchant state for security-sensitive global logout. */
export async function purgeAllOfflineData(): Promise<void> {
  await Promise.all([offlineDB.catalog.clear(), offlineDB.drafts.clear(), offlineDB.pendingSales.clear()]);
}

/* ---------- last-known open shift (so a reload while offline can keep selling provisional cash) ---------- */
export async function cacheSession(scope: Scope, session: unknown): Promise<void> {
  if (!scope.registerId) return;
  await offlineDB.drafts.put({ key: `${base(scope)}:${scope.registerId}:session`, accountId: scope.accountId, organizationId: scope.organizationId, storeId: scope.storeId, registerId: scope.registerId, dataJson: JSON.stringify(session), updatedAt: Date.now(), kind: 'session' });
}
export async function readCachedSession<T>(scope: Scope): Promise<T | null> {
  if (!scope.registerId) return null;
  const row = await offlineDB.drafts.get(`${base(scope)}:${scope.registerId}:session`);
  try { return row ? (JSON.parse(row.dataJson) as T) : null; } catch { return null; }
}
export const clearCachedSession = async (scope: Scope): Promise<void> => { if (scope.registerId) await offlineDB.drafts.delete(`${base(scope)}:${scope.registerId}:session`); };

/* ---------- small JSON read-through caches (registers, categories) + last signed-in identity ---------- */
type CacheScope = { accountId: string; organizationId: string };
const cacheKey = (s: CacheScope, name: string) => `${s.accountId}:${s.organizationId}:cache:${name}`;
export async function putJsonCache(scope: CacheScope, name: string, data: unknown): Promise<void> {
  await offlineDB.drafts.put({ key: cacheKey(scope, name), accountId: scope.accountId, organizationId: scope.organizationId, storeId: '', registerId: '', dataJson: JSON.stringify(data), updatedAt: Date.now(), kind: 'cache' });
}
export async function getJsonCache<T>(scope: CacheScope, name: string): Promise<T | null> {
  const row = await offlineDB.drafts.get(cacheKey(scope, name));
  try { return row ? (JSON.parse(row.dataJson) as T) : null; } catch { return null; }
}
/** Last identity for offline restarts. Holds profile/role/store names only: never tokens, passwords or the CSRF token. */
export async function cacheLastMe(kind: 'live' | 'demo', accountId: string, organizationId: string, me: unknown): Promise<void> {
  await offlineDB.drafts.put({ key: `last-me:${kind}`, accountId, organizationId, storeId: '', registerId: '', dataJson: JSON.stringify(me), updatedAt: Date.now(), kind: 'me' });
}
export async function readLastMe<T>(kind: 'live' | 'demo'): Promise<T | null> {
  const row = await offlineDB.drafts.get(`last-me:${kind}`);
  try { return row ? (JSON.parse(row.dataJson) as T) : null; } catch { return null; }
}

import { scanCodeKey } from '@storefront/domain';

export type ResolveResult<T> =
  | { kind: 'found'; item: T; via: 'local' | 'server' }
  | { kind: 'ambiguous' }
  | { kind: 'unknown'; offline: boolean }
  | { kind: 'error' };

export type ResolveDeps<T> = {
  index: ReadonlyMap<string, readonly T[]>;
  online: boolean;
  storeId?: string;
  /** Server lookup: serial → exact code → scale label (that order; see api.findVariantByCode). */
  lookup: (code: string, storeId?: string) => Promise<T | null>;
};

/** Local index first, then the server. Never guesses between candidates and never invents a result offline. */
export async function resolveScan<T>(code: string, deps: ResolveDeps<T>): Promise<ResolveResult<T>> {
  const key = scanCodeKey(code.trim());
  const hits: readonly T[] = key ? (deps.index.get(key) ?? []) : [];
  if (hits.length > 1) return { kind: 'ambiguous' };
  if (hits.length === 1) return { kind: 'found', item: hits[0]!, via: 'local' };
  if (!deps.online) return { kind: 'unknown', offline: true };
  try {
    const item = await deps.lookup(code, deps.storeId);
    return item ? { kind: 'found', item, via: 'server' } : { kind: 'unknown', offline: false };
  } catch {
    return { kind: 'error' };
  }
}

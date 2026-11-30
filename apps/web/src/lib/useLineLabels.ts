import { offlineDB, useLiveQuery, type CatalogCacheRecord } from './offline-db';
import { useSession } from '../state/session';

type Line = { variantId: string; name: string; sku: string };
const generic = (name: string) => !name.trim() || name.trim().toLowerCase() === 'default';

/**
 * Order-line snapshots from the server can carry only a variant label such as "Default".
 * When that happens we show the catalog name/SKU saved on this device instead. The server's snapshot stays the
 * source of truth for money; this only improves the human-readable label.
 */
export function useLineLabels<T extends Line>(lines: readonly T[]): (line: T) => { name: string; sku: string } {
  const { accountId } = useSession();
  const ids = lines.filter((l) => generic(l.name) || !l.sku).map((l) => l.variantId).filter(Boolean);
  const rows = useLiveQuery(
    () => (ids.length ? offlineDB.catalog.where('variantId').anyOf(ids).and((r) => r.accountId === accountId).toArray() : Promise.resolve([] as CatalogCacheRecord[])),
    [accountId, ids.join(',')], [] as CatalogCacheRecord[],
  );
  const byVariant = new Map(rows.map((r) => [r.variantId, r] as const));
  return (line) => {
    const hit = byVariant.get(line.variantId);
    return { name: generic(line.name) && hit ? hit.name : line.name, sku: line.sku || hit?.sku || '' };
  };
}

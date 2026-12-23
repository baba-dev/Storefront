import { useCallback, useMemo } from 'react';
import { useLocation } from 'react-router';

const KEY = 'storefront.labels.handoff';
const MAX_IDS = 200; // router state and this tab's storage
const MAX_URL_IDS = 50; // a link someone may share stays short

/** Which variants were sent to the labels page: router state, then `?ids=`, then the last handoff kept for this tab. */
export function useLabelHandoff(): { variantIds: string[]; setIds(ids: string[]): void } {
  const location = useLocation();
  const variantIds = useMemo(() => {
    const fromState = (location.state as { variantIds?: unknown } | null)?.variantIds;
    if (Array.isArray(fromState)) return fromState.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS);
    const ids = new URLSearchParams(location.search).get('ids');
    if (ids) return ids.split(',').map((x) => x.trim()).filter(Boolean).slice(0, MAX_URL_IDS);
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown;
      return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === 'string').slice(0, MAX_IDS) : [];
    } catch { return []; }
  }, [location.state, location.search]);
  const setIds = useCallback((ids: string[]) => {
    try { sessionStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX_IDS))); } catch { /* storage unavailable: handoff is best-effort */ }
  }, []);
  return { variantIds, setIds };
}

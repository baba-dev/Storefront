import { useCallback } from 'react';
import { useSession } from '../state/session';
import { formatMoney } from '../lib/money';

/** Formats minor units in the organization's currency and locale. */
export function useMoney() {
  const { me } = useSession();
  const currency = me?.organization?.currency ?? 'INR';
  const locale = me?.organization?.locale ?? 'en';
  const fmt = useCallback((minor: number) => formatMoney(minor, currency, locale), [currency, locale]);
  return { fmt, currency, locale };
}

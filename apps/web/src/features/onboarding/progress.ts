export type OnboardingFlag = 'finished' | 'skipped';
export type StepId = 'business' | 'tax' | 'products' | 'register' | 'ready' | 'receipts';
export type SettingsTab = 'business' | 'tax' | 'receipt' | 'stores' | 'team' | 'prefs' | 'shop';

const SETTINGS_TABS: readonly SettingsTab[] = ['business', 'tax', 'receipt', 'stores', 'team', 'prefs', 'shop'];
const flagKey = (orgId: string) => `storefront-onboarding:${orgId}`;

/** Per-organization, per-device record that the owner finished or skipped setup. */
export function readFlag(orgId: string): OnboardingFlag | null {
  try {
    const v = localStorage.getItem(flagKey(orgId));
    return v === 'finished' || v === 'skipped' ? v : null;
  } catch { return null; }
}
export function writeFlag(orgId: string, flag: OnboardingFlag): void {
  try { localStorage.setItem(flagKey(orgId), flag); } catch { /* storage unavailable: the owner may see setup again */ }
}

/** Existing merchants (products or orders) are never sent through setup. */
export function isOnboardingDone(i: { flag: OnboardingFlag | null; hasProducts: boolean; hasOrders: boolean }): boolean {
  return i.flag !== null || i.hasProducts || i.hasOrders;
}

/** Resume point after a refresh, derived from server state. */
export function deriveStartStep(i: { hasProducts: boolean; hasActiveShift: boolean }): StepId {
  if (i.hasActiveShift) return 'ready';
  return i.hasProducts ? 'register' : 'business';
}

export const settingsHref = (tab: SettingsTab): string => `/settings?tab=${tab}`;
export const parseSettingsTab = (value: string | null): SettingsTab | null =>
  SETTINGS_TABS.find((t) => t === value) ?? null;

import { useSyncExternalStore } from 'react';
import type { DemoSlug } from '../api/demo/profiles/types';

/**
 * Which demo outlet is open right now (null outside demo mode). Kept outside React state so the very first render of a shop screen already
 * knows it, instead of flashing "not available" for a tick while the demo service is looked up.
 */
let current: DemoSlug | null = null;
const listeners = new Set<() => void>();
export const getDemoOutlet = (): DemoSlug | null => current;
export function setDemoOutlet(slug: DemoSlug | null): void {
  if (slug === current) return;
  current = slug;
  for (const l of [...listeners]) l();
}
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const useDemoOutletValue = (): DemoSlug | null => useSyncExternalStore(subscribe, getDemoOutlet, getDemoOutlet);

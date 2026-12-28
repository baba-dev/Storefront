import { isDemoShopSlug, type DemoShopSlug } from '../../lib/demo-shop-slugs';
import { useDemoOutletValue } from '../../state/demo-outlet';
import type { DemoSlug } from '../../api/demo/profiles/types';

/** The open demo outlet, or null outside demo mode. */
export const useDemoOutlet = (): DemoSlug | null => useDemoOutletValue();
/** The open demo outlet only when it has a shop (everything but the classic demo); null for the classic demo and for live. */
export function useDemoShopOutlet(): DemoShopSlug | null {
  const slug = useDemoOutletValue();
  return slug && isDemoShopSlug(slug) ? slug : null;
}

/**
 * Live shop vs demo shop. The demo is selected ONLY by the explicit URL prefix /shop/demo, so a live deployment's /shop
 * can never reach the demo adapter and a demo visitor can never reach the real order endpoint: the router basename, the
 * api client and the storage keys all follow this single decision.
 */
import { isDemoShopSlug, type DemoShopSlug } from '../lib/demo-shop-slugs';

export type ShopMode = 'live' | 'demo';
export const LIVE_BASENAME = '/shop';
export const DEMO_BASENAME = '/shop/demo';

export function selectShopMode(pathname: string): ShopMode {
  return pathname === DEMO_BASENAME || pathname.startsWith(DEMO_BASENAME + '/') ? 'demo' : 'live';
}
/** Each demo outlet has its own shop under /shop/demo/<slug>; a live shop never has a slug. */
export const shopBasename = (mode: ShopMode, slug?: DemoShopSlug): string => (mode === 'demo' ? (slug ? `${DEMO_BASENAME}/${slug}` : DEMO_BASENAME) : LIVE_BASENAME);

/**
 * Which outlet a /shop/demo URL names. `bare` is true for /shop/demo itself (the entry sends it to the default outlet); any other
 * unknown segment is an outlet that does not exist. Paths outside /shop/demo never name an outlet.
 */
export function parseDemoPath(pathname: string): { slug: DemoShopSlug } | { slug: null; bare: boolean } {
  if (pathname === DEMO_BASENAME || pathname === DEMO_BASENAME + '/') return { slug: null, bare: true };
  if (!pathname.startsWith(DEMO_BASENAME + '/')) return { slug: null, bare: false };
  const segment = pathname.slice(DEMO_BASENAME.length + 1).split('/')[0] ?? '';
  return isDemoShopSlug(segment) ? { slug: segment } : { slug: null, bare: false };
}

let current: ShopMode = 'live';
/** Returns true when the mode actually changed (so callers know to reload mode-scoped state). */
export const setShopMode = (mode: ShopMode): boolean => { const changed = current !== mode; current = mode; return changed; };
export const getShopMode = (): ShopMode => current;
/** Demo and live shoppers share an origin, so demo state gets its own storage keys and can never mix with a real cart or attempt. */
export const modeKey = (base: string): string => (current === 'demo' ? base.replace(/^shop-/, 'shop-demo-') : base);

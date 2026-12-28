/**
 * Live shop vs demo shop. The demo is selected ONLY by the explicit URL prefix /shop/demo, so a live deployment's /shop
 * can never reach the demo adapter and a demo visitor can never reach the real order endpoint: the router basename, the
 * api client and the storage keys all follow this single decision.
 */
export type ShopMode = 'live' | 'demo';
export const LIVE_BASENAME = '/shop';
export const DEMO_BASENAME = '/shop/demo';

export function selectShopMode(pathname: string): ShopMode {
  return pathname === DEMO_BASENAME || pathname.startsWith(DEMO_BASENAME + '/') ? 'demo' : 'live';
}
export const shopBasename = (mode: ShopMode): string => (mode === 'demo' ? DEMO_BASENAME : LIVE_BASENAME);

let current: ShopMode = 'live';
/** Returns true when the mode actually changed (so callers know to reload mode-scoped state). */
export const setShopMode = (mode: ShopMode): boolean => { const changed = current !== mode; current = mode; return changed; };
export const getShopMode = (): ShopMode => current;
/** Demo and live shoppers share an origin, so demo state gets its own storage keys and can never mix with a real cart or attempt. */
export const modeKey = (base: string): string => (current === 'demo' ? base.replace(/^shop-/, 'shop-demo-') : base);

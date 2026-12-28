/** The five demo outlets that have a shop. Kept apart from the order store so the live shop can recognise a demo path without loading it. */
export type DemoShopSlug = 'toys' | 'grocers' | 'mall' | 'pharmacy' | 'electronics';
export const DEMO_SHOP_SLUGS: readonly DemoShopSlug[] = ['toys', 'grocers', 'mall', 'pharmacy', 'electronics'];
export const isDemoShopSlug = (s: string): s is DemoShopSlug => (DEMO_SHOP_SLUGS as readonly string[]).includes(s);

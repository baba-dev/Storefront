import type { DemoShopSlug } from '../../lib/demo-shop-orders';
import { buildCatalogue, type DemoCatalogue } from './shared';

export type { DemoCatalogue } from './shared';

/** One dynamic import per outlet: a visitor only downloads the demo shop they open. */
const loaders: Record<DemoShopSlug, () => Promise<DemoCatalogue>> = {
  toys: async () => buildCatalogue((await import('./toys')).toys),
  grocers: async () => buildCatalogue((await import('./grocers')).grocers),
  mall: async () => buildCatalogue((await import('./mall')).mall),
  pharmacy: async () => buildCatalogue((await import('./pharmacy')).pharmacy),
  electronics: async () => buildCatalogue((await import('./electronics')).electronics),
};

export const loadDemoCatalogue = (slug: DemoShopSlug): Promise<DemoCatalogue> => loaders[slug]();

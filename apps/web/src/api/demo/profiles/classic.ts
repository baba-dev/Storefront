import { demoCategories, demoCustomers, demoOrg, demoProducts, demoRegisters, demoStores, demoTeam, seedInventory } from '../seed';
import type { DemoProfile } from './types';

/** The original generic demo shop. Unlisted in the picker; kept so existing flows and tests stay stable. */
export const classicProfile: DemoProfile = {
  slug: 'classic',
  checklist: ['Open a shift on the front counter', 'Scan or tap a product and take a cash payment', 'Try the Demo tools tab in Settings'],
  build: () => ({
    org: structuredClone(demoOrg), stores: structuredClone(demoStores), registers: structuredClone(demoRegisters), team: structuredClone(demoTeam),
    categories: structuredClone(demoCategories), products: structuredClone(demoProducts), inventory: seedInventory(), customers: structuredClone(demoCustomers),
    orders: [], serialItems: [], inventoryBatches: [], bundles: [],
  }),
};

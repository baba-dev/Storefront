import type {
  BundleDefinition, Category, Customer, InventoryBatch, InventoryItem, Order, Organization, Product, Register, SerialItem, Store, TeamMember,
} from '../../types';

export type DemoSlug = 'toys' | 'grocers' | 'mall' | 'pharmacy' | 'electronics' | 'classic';

/** Everything the in-memory demo service needs to start a shop. Pure data; no runtime state. */
export type DemoSeed = {
  org: Organization; stores: Store[]; registers: Register[]; team: TeamMember[]; categories: Category[]; products: Product[];
  inventory: InventoryItem[]; customers: Customer[]; orders: Order[]; serialItems: SerialItem[]; inventoryBatches: InventoryBatch[]; bundles: BundleDefinition[];
};

export type DemoProfile = {
  slug: DemoSlug;
  /** Short "Try this" prompts shown in the demo guide. */
  checklist: string[];
  /** Deterministic for the same UTC day of `now`; all relative dates (expiry, order history) anchor to it. */
  build(now: Date): DemoSeed;
};

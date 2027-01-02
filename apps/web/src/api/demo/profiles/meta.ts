import type { DemoSlug } from './types';

/** Static card data for the picker. Kept tiny so the picker never downloads a profile. */
export type DemoMeta = { slug: Exclude<DemoSlug, 'classic'>; name: string; tagline: string; orders: number; highlights: string[] };

export const DEMO_META: DemoMeta[] = [
  { slug: 'toys', name: 'Tinker Town Toys', tagline: 'A toy shop that sells gift sets and wraps them at the till.', orders: 214, highlights: ['Bundles', 'Gift wrap service'] },
  { slug: 'grocers', name: 'Green Basket Grocers', tagline: 'Fresh produce sold by weight, with dated stock to watch.', orders: 342, highlights: ['Weighted produce', '11 expiry batches'] },
  { slug: 'mall', name: 'Orchid Square Mall', tagline: 'Three mall stores, one owner, and customers who pay in two ways.', orders: 419, highlights: ['3 stores', 'Split payments'] },
  { slug: 'pharmacy', name: 'CareWell Pharmacy', tagline: 'Medicines tracked by batch, including a lot that has expired.', orders: 204, highlights: ['29 batches', 'Expired lot', 'Near-expiry lot'] },
  { slug: 'electronics', name: 'Circuit City Electronics', tagline: 'Phones and laptops sold by IMEI or serial, with warranty.', orders: 136, highlights: ['289 IMEI and serial items', 'Warranty', 'Bundle'] },
];

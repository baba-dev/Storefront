import type { Category, Customer, InventoryItem, Organization, Product, TeamMember, Variant } from '../../types';
import { DEMO_IDS } from '../seed';
import type { Rng } from './rng';

/** Deterministic UUID-shaped ids, namespaced per profile so shops never share ids. */
export const idGen = (ns: number) => { let n = 0; return () => `${String(ns).padStart(8, '0')}-0000-4000-8000-${String(++n).padStart(12, '0')}`; };

/** The seeded history ends at 23:59 UTC yesterday, so it is stable all day and never in the future. */
export const historyEnd = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 60_000);
export const DAY_MS = 86_400_000;
/** Start of the UTC day of `now`; expiry dates are offsets from this. */
export const dayStart = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

export function ean13(first12: string): string {
  const sum = [...first12].reduce((n, ch, i) => n + Number(ch) * (i % 2 === 0 ? 1 : 3), 0);
  return first12 + String((10 - (sum % 10)) % 10);
}

export const makeOrg = (name: string, over: Partial<Organization> = {}): Organization => ({
  id: DEMO_IDS.org, name: `${name} (sample)`, currency: 'INR', locale: 'en-IN', defaultTaxRateBps: 1800, taxInclusive: false,
  receiptHeader: 'DEMO RECEIPT — NOT A REAL SALE', receiptFooter: 'Sample data only. No payment was taken.', cashRoundingMinor: 0,
  plan: 'Demo (no billing)', fiscalYearStartMonth: 4, ...over,
});

/** team[0] must stay the owner with DEMO_IDS.user: the demo service identifies "me" by that id. */
export const makeTeam = (gen: () => string, storeIds: string[], names: { manager: string; cashier: string }): TeamMember[] => [
  { id: DEMO_IDS.user, name: 'Demo Owner', email: 'owner@demo.invalid', role: 'owner', status: 'active', storeIds },
  { id: gen(), name: `${names.manager} (manager)`, email: 'manager@demo.invalid', role: 'manager', status: 'active', storeIds },
  { id: gen(), name: `${names.cashier} (cashier)`, email: 'cashier@demo.invalid', role: 'cashier', status: 'active', storeIds },
];

const PEOPLE = ['Aarav Sharma', 'Priya Mehta', 'Rohan Iyer', 'Ananya Rao', 'Vikram Nair', 'Sneha Kulkarni', 'Imran Qureshi', 'Divya Menon'];
export const makeCustomers = (gen: () => string, now: Date, count = 8): Customer[] =>
  PEOPLE.slice(0, count).map((name, i) => ({
    id: gen(), name, email: i % 3 === 2 ? null : `${name.split(' ')[0]!.toLowerCase()}@example.test`, phone: `+91 90000 0${String(i + 1).padStart(4, '0')}`,
    notes: null, createdAt: new Date(dayStart(now) - (30 + i * 11) * DAY_MS).toISOString(),
  }));

export const makeCategories = (gen: () => string, names: string[]): Category[] => names.map((name) => ({ id: gen(), name }));

export type VariantSpec = { name?: string; sku: string; price: number; cost?: number; tax?: number } & Partial<Variant>;
/** Prices are given in minor units (paise). */
export function makeProduct(gen: () => string, barcodeBase: string, name: string, categoryId: string, specs: VariantSpec[], description = ''): Product {
  const productId = gen();
  const variants: Variant[] = specs.map(({ name: vName, sku, price, cost, tax, ...extra }) => {
    const id = gen();
    // The item part of the EAN is the variant's own sequence number, so no two products share a code.
    return {
      id, productId, name: vName ?? 'Default', sku, barcode: ean13(`${barcodeBase}${id.slice(-8)}`),
      priceMinor: price, costMinor: cost ?? Math.round(price * 0.55), currency: 'INR', taxRateBps: tax ?? 1800, trackStock: true, allowBackorder: false, ...extra,
    };
  });
  return { id: productId, name, categoryId, description, imageUrl: null, active: true, variants };
}

/** Opening stock for every stock-tracked variant, per store. */
export function stockRows(rng: Rng, products: Product[], storeIds: string[], range: [number, number], threshold = 5): InventoryItem[] {
  const rows: InventoryItem[] = [];
  for (const p of products) for (const v of p.variants) {
    if (!v.trackStock) continue;
    for (const storeId of storeIds) {
      const onHand = rng.int(range[0], range[1]);
      rows.push({ variantId: v.id, storeId, onHand, lowStockThreshold: threshold, avgCostMinor: v.costMinor ?? 0, totalCostMinor: onHand * (v.costMinor ?? 0) });
    }
  }
  return rows;
}

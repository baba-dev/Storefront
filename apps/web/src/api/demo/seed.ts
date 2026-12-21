import type { Category, Customer, InventoryItem, Organization, Product, Register, Store, TeamMember } from '../types';

/** Deterministic demo UUIDs so tests and screenshots are stable. */
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const DEMO_IDS = {
  org: id(1), storeMain: id(10), storeOutlet: id(11), regMain: id(20), regMain2: id(21), regOutlet: id(22), user: id(30),
};

export const demoOrg: Organization = {
  id: DEMO_IDS.org, name: 'Demo Retail Co. (sample)', currency: 'INR', locale: 'en-IN', defaultTaxRateBps: 1800, taxInclusive: false,
  receiptHeader: 'DEMO RECEIPT — NOT A REAL SALE', receiptFooter: 'Sample data only. No payment was taken.', cashRoundingMinor: 0, plan: 'Demo (no billing)',
};
export const demoStores: Store[] = [
  { id: DEMO_IDS.storeMain, name: 'Indiranagar Flagship', address: '12 Church Street, Bengaluru', timezone: 'Asia/Kolkata', active: true },
  { id: DEMO_IDS.storeOutlet, name: 'Koramangala Outlet', address: '5th Block, Bengaluru', timezone: 'Asia/Kolkata', active: true },
];
export const demoRegisters: Register[] = [
  { id: DEMO_IDS.regMain, storeId: DEMO_IDS.storeMain, name: 'Front counter', active: true },
  { id: DEMO_IDS.regMain2, storeId: DEMO_IDS.storeMain, name: 'Express lane', active: true },
  { id: DEMO_IDS.regOutlet, storeId: DEMO_IDS.storeOutlet, name: 'Outlet till', active: true },
];
export const demoCategories: Category[] = [
  { id: id(40), name: 'Electronics' }, { id: id(41), name: 'Accessories' }, { id: id(42), name: 'Lifestyle' }, { id: id(43), name: 'Home' },
];
const v = (n: number, productId: string, name: string, sku: string, barcode: string, priceMinor: number, taxRateBps = 1800, trackStock = true) =>
  ({ id: id(200 + n), productId, name, sku, barcode, priceMinor, currency: 'INR', taxRateBps, trackStock, allowBackorder: false });
const p = (n: number, name: string, categoryId: string, variants: Product['variants'], description = ''): Product =>
  ({ id: id(100 + n), name, categoryId, description, imageUrl: null, active: true, variants });
const [electronics, accessories, lifestyle, home] = demoCategories.map((c) => c.id) as [string, string, string, string];

export const demoProducts: Product[] = [
  p(1, 'Wireless earbuds', electronics, [v(1, id(101), 'Default', 'EAR-001', '8901000000011', 499900)]),
  p(2, 'Smart speaker', electronics, [v(2, id(102), 'Default', 'SPK-002', '8901000000028', 289800)]),
  p(3, 'USB-C cable 1m', accessories, [v(3, id(103), 'White', 'CBL-003-W', '8901000000035', 49900, 1800), v(4, id(103), 'Black', 'CBL-003-B', '8901000000042', 49900, 1800)]),
  p(4, 'Phone case', accessories, [v(5, id(104), 'Small', 'CAS-004-S', '8901000000059', 79900), v(6, id(104), 'Large', 'CAS-004-L', '8901000000066', 89900)]),
  p(5, 'Canvas tote bag', lifestyle, [v(7, id(105), 'Natural', 'TOT-005', '8901000000073', 129900, 500)]),
  p(6, 'Steel water bottle', lifestyle, [v(8, id(106), '750 ml', 'BOT-006', '8901000000080', 169900, 1200)]),
  p(7, 'Ceramic mug', home, [v(9, id(107), 'Sand', 'MUG-007', '8901000000097', 69900, 1200)]),
  p(8, 'Scented candle', home, [v(10, id(108), 'Cedar', 'CAN-008', '8901000000103', 89900, 1200)]),
  p(9, 'Desk lamp', home, [v(11, id(109), 'Warm white', 'LMP-009', '8901000000110', 349900)]),
  p(10, 'Notebook (A5)', lifestyle, [v(12, id(110), 'Dotted', 'NTB-010', '8901000000127', 39900, 1200)]),
  p(11, 'Portable charger', electronics, [v(13, id(111), '10,000 mAh', 'CHG-011', '8901000000134', 189900)]),
  p(12, 'Gift wrapping (service)', lifestyle, [v(14, id(112), 'Standard', 'SVC-012', '8901000000141', 19900, 1800, false)]),
];
export const demoCustomers: Customer[] = [
  { id: id(300), name: 'Aarav Sharma', email: 'aarav@example.test', phone: '+91 90000 00001', notes: 'Prefers email receipts', createdAt: '2026-09-14T09:00:00Z' },
  { id: id(301), name: 'Priya Mehta', email: 'priya@example.test', phone: '+91 90000 00002', notes: null, createdAt: '2026-10-02T09:00:00Z' },
  { id: id(302), name: 'Rohan Iyer', email: null, phone: '+91 90000 00003', notes: null, createdAt: '2026-11-01T09:00:00Z' },
];
export const demoTeam: TeamMember[] = [
  { id: DEMO_IDS.user, name: 'Demo Owner', email: 'owner@demo.invalid', role: 'owner', status: 'active', storeIds: [DEMO_IDS.storeMain, DEMO_IDS.storeOutlet] },
  { id: id(31), name: 'Meera (manager)', email: 'meera@demo.invalid', role: 'manager', status: 'active', storeIds: [DEMO_IDS.storeMain] },
  { id: id(32), name: 'Kabir (cashier)', email: 'kabir@demo.invalid', role: 'cashier', status: 'active', storeIds: [DEMO_IDS.storeMain] },
];
export function seedInventory(): InventoryItem[] {
  const out: InventoryItem[] = [];
  for (const prod of demoProducts) for (const variant of prod.variants) {
    if (!variant.trackStock) continue;
    out.push({ variantId: variant.id, storeId: DEMO_IDS.storeMain, onHand: 6 + ((Number(variant.id.slice(-3)) * 7) % 30), lowStockThreshold: 5 });
    out.push({ variantId: variant.id, storeId: DEMO_IDS.storeOutlet, onHand: 3 + ((Number(variant.id.slice(-3)) * 5) % 14), lowStockThreshold: 4 });
  }
  // One deliberately low, one deliberately single-unit item for conflict demos.
  const low = out.find((i) => i.variantId === id(209) && i.storeId === DEMO_IDS.storeMain);
  if (low) low.onHand = 1;
  const lowStock = out.find((i) => i.variantId === id(210) && i.storeId === DEMO_IDS.storeMain);
  if (lowStock) lowStock.onHand = 3;
  return out;
}
export const demoId = id;

/** Receipt-only extras for the Beautiful preset (kept out of the catalog so register tiles are unchanged). */
const art = (bg: string, fg: string, glyph: string) =>
  'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="16" fill="${bg}"/><text x="48" y="62" font-size="44" text-anchor="middle" fill="${fg}" font-family="sans-serif">${glyph}</text></svg>`);
export const demoReceiptExtras: Record<string, { imageUrl: string; shortDescription: string }> = {
  [id(101)]: { imageUrl: art('#F3E3D3', '#8A4B22', 'E'), shortDescription: 'True wireless, 24h battery' },
  [id(102)]: { imageUrl: art('#E1ECE6', '#2F6B52', 'S'), shortDescription: 'Voice assistant, 360° sound' },
  [id(103)]: { imageUrl: art('#E6E9F3', '#3B4A8A', 'C'), shortDescription: 'Braided USB-C, 1 m' },
  [id(104)]: { imageUrl: art('#F3E1E6', '#8A3B52', 'P'), shortDescription: 'Shock-absorbing phone case' },
  [id(105)]: { imageUrl: art('#F1EBDD', '#7A6A3B', 'T'), shortDescription: 'Heavy canvas, zip pocket' },
  [id(106)]: { imageUrl: art('#E1EEF1', '#2F6B7A', 'B'), shortDescription: 'Insulated steel, 750 ml' },
  [id(107)]: { imageUrl: art('#F3E8D3', '#8A6A22', 'M'), shortDescription: 'Hand-glazed ceramic mug' },
  [id(108)]: { imageUrl: art('#F1E1D3', '#8A4B22', 'K'), shortDescription: 'Cedar scented, 40h burn' },
  [id(109)]: { imageUrl: art('#F3F0D3', '#8A8222', 'L'), shortDescription: 'Dimmable warm-white LED' },
  [id(110)]: { imageUrl: art('#E6E3F3', '#4B3B8A', 'N'), shortDescription: 'A5 dotted, 120 pages' },
  [id(111)]: { imageUrl: art('#E1F1E6', '#2F7A4B', 'W'), shortDescription: '10,000 mAh fast charge' },
  [id(112)]: { imageUrl: art('#F3E1F1', '#8A3B82', 'G'), shortDescription: 'Standard gift wrapping' },
};

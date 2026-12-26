import type { BundleDefinition, Product, Register, SerialItem, Store, Variant } from '../../types';
import { generateOrders } from './orders';
import { DAY_MS, dayStart, historyEnd, idGen, makeCategories, makeCustomers, makeOrg, makeProduct, makeTeam, stockRows } from './kit';
import { mulberry32 } from './rng';
import type { DemoProfile } from './types';

const R = (rupees: number) => rupees * 100;
const luhnDigit = (body: string) => {
  const sum = [...body].reverse().reduce((n, ch, i) => { let d = Number(ch); if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; } return n + d; }, 0);
  return String((10 - (sum % 10)) % 10);
};

export const electronicsProfile: DemoProfile = {
  slug: 'electronics',
  checklist: [
    'Open Inventory, then Product tracking, then Serials & IMEI: copy an in-stock IMEI and scan or type it at the register to sell that exact unit',
    'In Serials & IMEI, find a sold unit and read when its warranty ends',
    'Sell the "Phone starter pack" bundle: case, charger and screen guard for one price',
  ],

  build(now) {
    const gen = idGen(7), rng = mulberry32(136);
    const cats = makeCategories(gen, ['Phones', 'Computers', 'TV & audio', 'Accessories']);
    const [phones, computers, tv, acc] = cats.map((c) => c.id) as [string, string, string, string];
    // [name, category, sku, rupees, units, kind, warranty months]
    const serialSpecs: [string, string, string, number, number, 'imei' | 'serial', number][] = [
      ['Nova X1 (128 GB)', phones, 'PH-NX1', 17999, 40, 'imei', 12], ['Nova X1 Pro (256 GB)', phones, 'PH-NXP', 27999, 38, 'imei', 12], ['Atlas S5', phones, 'PH-AS5', 34999, 36, 'imei', 12],
      ['Atlas S5 Ultra', phones, 'PH-ASU', 59999, 30, 'imei', 12], ['Zen Fold', phones, 'PH-ZNF', 89999, 28, 'imei', 12],
      ['Aero 14 laptop', computers, 'CP-A14', 54999, 22, 'serial', 24], ['Aero 15 Creator', computers, 'CP-A15', 89999, 18, 'serial', 24], ['Student Book 11', computers, 'CP-SB11', 28999, 16, 'serial', 12],
      ['Slate 10 tablet', computers, 'CP-SL10', 21999, 14, 'serial', 12], ['43-inch 4K TV', tv, 'TV-43K', 29999, 12, 'serial', 24], ['55-inch OLED TV', tv, 'TV-55O', 79999, 9, 'serial', 24],
      ['Pulse smartwatch', tv, 'TV-PLS', 7999, 26, 'serial', 12],
    ];
    const products: Product[] = serialSpecs.map(([name, cat, sku, rupees, , kind, months]) =>
      makeProduct(gen, '8907', name, cat, [{ sku, price: R(rupees), tax: 1800, trackingMode: 'serial' as Variant['trackingMode'] }], `${months} months warranty. Sold by ${kind === 'imei' ? 'IMEI' : 'serial number'}.`));
    const plain = (name: string, cat: string, sku: string, rupees: number) => { const p = makeProduct(gen, '8907', name, cat, [{ sku, price: R(rupees), tax: 1800 }]); products.push(p); return p; };
    const caseP = plain('Phone case', acc, 'AC-CASE', 499), chargerP = plain('Fast charger 33 W', acc, 'AC-CHG', 1299), guardP = plain('Screen guard', acc, 'AC-GRD', 299);
    plain('USB-C cable', acc, 'AC-CBL', 399); plain('Wireless earbuds', tv, 'TV-EAR', 2999); plain('Power bank 10,000 mAh', acc, 'AC-PWR', 1799);
    const mouseP = plain('Wireless mouse', acc, 'AC-MOU', 699), keyP = plain('Keyboard', acc, 'AC-KEY', 1499), sleeveP = plain('Laptop sleeve', acc, 'AC-SLV', 899); plain('HDMI cable 2 m', acc, 'AC-HDM', 499);
    const bundleSpecs: [string, string, number, Product[]][] = [
      ['Phone starter pack', 'BND-PHN', 1799, [caseP, chargerP, guardP]], ['Work-from-home kit', 'BND-WFH', 2699, [mouseP, keyP, sleeveP]],
    ];
    const bundles: BundleDefinition[] = [];
    for (const [name, sku, rupees, parts] of bundleSpecs) {
      const prod = makeProduct(gen, '8907', name, acc, [{ sku, price: R(rupees), tax: 1800, trackStock: false, isBundle: true }]);
      products.push(prod);
      bundles.push({ variantId: prod.variants[0]!.id, productName: name, variantName: 'Default', sku, priceMinor: R(rupees),
        components: parts.map((p) => ({ variantId: p.variants[0]!.id, productName: p.name, variantName: 'Default', sku: p.variants[0]!.sku, quantity: 1 })) });
    }
    const store: Store = { id: gen(), name: 'Circuit City Electronics', code: 'CIRCTY', address: '33 Brigade Road, Bengaluru', timezone: 'Asia/Kolkata', active: true };
    const registers: Register[] = ['Showroom counter', 'Service desk'].map((name) => ({ id: gen(), storeId: store.id, name, active: true }));
    const team = makeTeam(gen, [store.id], { manager: 'Rhea', cashier: 'Dev' });
    const customers = makeCustomers(gen, now, 8);

    // 289 units across statuses; units sold in the order history are marked after generation.
    const t0 = dayStart(now);
    const serialItems: SerialItem[] = [];
    serialSpecs.forEach(([name, , sku, , units, kind, months], vi) => {
      const v = products[vi]!.variants[0]!;
      for (let n = 1; n <= units; n++) {
        const identifier = kind === 'imei' ? (() => { const body = `35${String(vi).padStart(2, '0')}${String(n).padStart(10, '0')}`; return body + luhnDigit(body); })() : `SN${sku.replace(/\D/g, '')}${String(vi * 1000 + n).padStart(6, '0')}`;
        serialItems.push({ id: gen(), storeId: store.id, variantId: v.id, kind, identifier, status: 'in_stock', warrantyMonths: months, note: null,
          receivedAt: new Date(t0 - 120 * DAY_MS).toISOString(), soldOrderId: null, soldAt: null, warrantyExpiresAt: null, productName: name, variantName: 'Default', sku: v.sku });
      }
    });
    const pools = new Map<string, string[]>();
    for (const s of serialItems) pools.set(s.variantId, [...(pools.get(s.variantId) ?? []), s.id]);
    const serialVariants = products.slice(0, serialSpecs.length).map((p) => p.variants[0]!);
    const plainVariants = products.slice(serialSpecs.length).filter((p) => !p.variants[0]!.isBundle).map((p) => p.variants[0]!);
    const orders = generateOrders({
      rng, now: historyEnd(now), count: 136, days: 90, stores: [store], registers, products, customers, cashiers: ['Dev', 'Rhea'], orgCurrency: 'INR', returnRate: 0.06,
      tenderMix: [[['cash'], 1], [['manual_upi'], 3], [['external_card'], 5]], bundles, serialItems,
      basket: (r) => {
        const lines: { variantId: string; quantity: number; serialItemIds?: string[] }[] = [];
        const sv = r.pick(serialVariants), pool = pools.get(sv.id)!;
        if (r.next() < 0.5 && pool.length > 8) lines.push({ variantId: sv.id, quantity: 1, serialItemIds: [pool.splice(r.int(0, pool.length - 1), 1)[0]!] });
        if (r.next() < 0.22) lines.push({ variantId: r.pick(bundles).variantId, quantity: 1 });
        if (r.next() < 0.6 || lines.length === 0) lines.push({ variantId: r.pick(plainVariants).id, quantity: r.int(1, 2) });
        return lines;
      },
    });
    for (const o of orders) for (const l of o.lines) for (const u of l.serials ?? []) {
      const s = serialItems.find((x) => x.id === u.id)!;
      Object.assign(s, { status: 'sold', soldOrderId: o.id, soldAt: o.createdAt, warrantyExpiresAt: u.warrantyExpiresAt ?? null });
    }
    const inventory = stockRows(rng, products, [store.id], [8, 40]);
    for (const row of inventory) {
      const v = products.flatMap((p) => p.variants).find((x) => x.id === row.variantId)!;
      if (v.trackingMode === 'serial') row.onHand = serialItems.filter((s) => s.variantId === v.id && s.status === 'in_stock').length;
      row.totalCostMinor = row.onHand * (v.costMinor ?? 0);
    }
    return { org: makeOrg('Circuit City Electronics'), stores: [store], registers, team, categories: cats, products, customers, orders, serialItems, inventoryBatches: [], bundles, inventory };
  },
};

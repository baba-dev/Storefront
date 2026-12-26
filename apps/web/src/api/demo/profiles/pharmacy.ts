import type { InventoryBatch, Product, Register, Store } from '../../types';
import { generateOrders } from './orders';
import { DAY_MS, dayStart, historyEnd, idGen, makeCategories, makeCustomers, makeOrg, makeProduct, makeTeam, stockRows } from './kit';
import { mulberry32 } from './rng';
import type { DemoProfile } from './types';

const R = (rupees: number) => rupees * 100;

export const pharmacyProfile: DemoProfile = {
  slug: 'pharmacy',
  checklist: [
    'Open Inventory, then Product tracking, then Batches & expiry: find the quarantined lot that has already expired',
    'Check "Expired / next 30 days": one lot is close to running out of date',
    'Press Quarantine or Activate on a lot to see its status change',
  ],

  build(now) {
    const gen = idGen(6), rng = mulberry32(204);
    const cats = makeCategories(gen, ['Pain & fever', 'Cold & allergy', 'Digestive', 'Vitamins', 'First aid', 'Personal care']);
    const [pain, cold, digest, vitamins, firstAid, care] = cats.map((c) => c.id) as [string, string, string, string, string, string];
    // Order matters: the near-expiry lot sits on the first item, the expired lot on the fourth.
    const meds: [string, string, string, number, number][] = [
      ['Paracetamol 500 mg (strip of 15)', pain, 'MED-PCM', 32, 500], ['Ibuprofen 400 mg (strip of 10)', pain, 'MED-IBU', 28, 500], ['Diclofenac gel 30 g', pain, 'MED-DCG', 110, 1200],
      ['Pantoprazole 40 mg (strip of 10)', digest, 'MED-PAN', 95, 500], ['Antacid gel 170 ml', digest, 'MED-ANT', 120, 1200], ['ORS sachet (pack of 5)', digest, 'MED-ORS', 60, 500],
      ['Cetirizine 10 mg (strip of 10)', cold, 'MED-CET', 24, 500], ['Cough syrup 100 ml', cold, 'MED-CGH', 98, 1200], ['Nasal spray 10 ml', cold, 'MED-NAS', 85, 1200],
      ['Vitamin C 500 mg (60 tabs)', vitamins, 'VIT-C60', 210, 1200], ['Vitamin D3 60k (pack of 4)', vitamins, 'VIT-D3', 150, 1200], ['Multivitamin (30 tabs)', vitamins, 'VIT-MUL', 320, 1800],
      ['Antiseptic cream 20 g', firstAid, 'AID-ANC', 65, 1200], ['Eye drops 10 ml', firstAid, 'AID-EYE', 140, 1200], ['Amoxicillin 500 mg (strip of 10, Rx)', pain, 'MED-AMX', 110, 500],
      ['Calcium + D3 (30 tabs)', vitamins, 'VIT-CAL', 180, 1200],
    ];
    const products: Product[] = meds.map(([name, cat, sku, rupees, tax]) => makeProduct(gen, '8906', name, cat, [{ sku, price: R(rupees), tax, batchTracking: true }]));
    const plain = (name: string, cat: string, sku: string, rupees: number, tax = 1200) => products.push(makeProduct(gen, '8906', name, cat, [{ sku, price: R(rupees), tax }]));
    plain('Digital thermometer', firstAid, 'AID-THM', 220, 1800); plain('Crepe bandage 10 cm', firstAid, 'AID-BND', 60); plain('Adhesive bandages (20)', firstAid, 'AID-ADH', 45);
    plain('Hand sanitiser 100 ml', care, 'CAR-SAN', 55, 1800); plain('Face masks (pack of 10)', care, 'CAR-MSK', 90, 500); plain('Cotton roll 100 g', firstAid, 'AID-COT', 40);
    plain('Baby diapers (pack of 20)', care, 'CAR-DIA', 349, 1200); plain('Toothpaste 150 g', care, 'CAR-TPT', 99, 1800); plain('Blood pressure monitor', firstAid, 'AID-BPM', 1699, 1800);
    plain('Glucose test strips (25)', firstAid, 'AID-GLU', 650, 1200);
    const store: Store = { id: gen(), name: 'CareWell Pharmacy', code: 'CAREWL', address: '8 MG Road, Hyderabad', timezone: 'Asia/Kolkata', active: true };
    const registers: Register[] = ['Dispensary counter', 'Wellness counter'].map((name) => ({ id: gen(), storeId: store.id, name, active: true }));
    const team = makeTeam(gen, [store.id], { manager: 'Dr. Iqbal', cashier: 'Sunita' });
    const customers = makeCustomers(gen, now, 8);

    // 29 lots: 13 items with two, 3 with one. All dates are offsets from today so "expired" never goes stale.
    const t0 = dayStart(now);
    const batchProducts = products.slice(0, meds.length);
    const lotCounts = batchProducts.map((_, i) => (i < 13 ? 2 : 1));
    const inventoryBatches: InventoryBatch[] = [];
    batchProducts.forEach((p, i) => {
      const v = p.variants[0]!;
      for (let k = 0; k < lotCounts[i]!; k++) {
        const nearLot = i === 0 && k === 0, expiredLot = i === 3 && k === 0;
        const days = expiredLot ? -12 : nearLot ? 18 : rng.int(90, 540);
        inventoryBatches.push({
          id: gen(), storeId: store.id, variantId: v.id, batchNumber: `${v.sku.slice(-3)}${String(k + 1).padStart(2, '0')}${i % 7}`,
          expiryAt: new Date(t0 + days * DAY_MS).toISOString(), quantity: expiredLot ? 14 : nearLot ? 9 : rng.int(10, 40),
          status: expiredLot ? 'quarantined' : 'active', note: expiredLot ? 'Expired: do not sell. Awaiting supplier return.' : null,
          receivedAt: new Date(t0 + (days - 540) * DAY_MS).toISOString(),
        });
      }
    });
    const inventory = stockRows(rng, products, [store.id], [15, 60]);
    for (const row of inventory) {
      const v = products.flatMap((p) => p.variants).find((x) => x.id === row.variantId)!;
      if (v.batchTracking) row.onHand = inventoryBatches.filter((b) => b.variantId === v.id).reduce((n, b) => n + b.quantity, 0);
      row.totalCostMinor = row.onHand * (v.costMinor ?? 0);
    }
    const sellable = products.flatMap((p) => p.variants);
    const orders = generateOrders({
      rng, now: historyEnd(now), count: 204, days: 90, stores: [store], registers, products, customers, cashiers: ['Sunita', 'Dr. Iqbal'], orgCurrency: 'INR', returnRate: 0.06,
      tenderMix: [[['cash'], 3], [['manual_upi'], 5], [['external_card'], 2]],
      basket: (r) => Array.from({ length: r.int(1, 4) }, () => ({ variantId: r.pick(sellable).id, quantity: r.int(1, 3) })),
    });
    return {
      org: makeOrg('CareWell Pharmacy', { defaultTaxRateBps: 1200 }), stores: [store], registers, team, categories: cats, products, customers, orders,
      serialItems: [], inventoryBatches, bundles: [], inventory,
    };
  },
};

import type { InventoryBatch, Product, Register, Store } from '../../types';
import { generateOrders } from './orders';
import { DAY_MS, dayStart, ean13, historyEnd, idGen, makeCategories, makeCustomers, makeOrg, makeProduct, makeTeam, stockRows } from './kit';
import { mulberry32 } from './rng';
import type { DemoProfile } from './types';

const R = (rupees: number) => rupees * 100;

const TOMATO_750G = ean13('20' + '10001' + '00750');

export const grocersProfile: DemoProfile = {
  slug: 'grocers',
  checklist: [
    `At the register, type or scan ${TOMATO_750G}: 750 g of tomatoes are added, priced by weight`,
    'Open Inventory, then Product tracking, then Batches & expiry: eleven dated lots, with the soonest expiry to watch',
    'Open Inventory, then Product tracking, then Weighted & scales: see each produce item and its scale code',
  ],

  build(now) {
    const gen = idGen(4), rng = mulberry32(342);
    const cats = makeCategories(gen, ['Fresh produce', 'Dairy & bakery', 'Staples', 'Snacks & drinks', 'Household']);
    const [produce, dairy, staples, snacks, household] = cats.map((c) => c.id) as [string, string, string, string, string];
    const products: Product[] = [];
    const weightedSpecs: [string, number][] = [['Tomato', 40], ['Onion', 35], ['Potato', 30], ['Banana', 60], ['Apple', 180], ['Carrot', 55], ['Spinach', 45], ['Mango', 150], ['Grapes', 120], ['Capsicum', 90]];
    weightedSpecs.forEach(([name, rupeesPerKg], i) => products.push(makeProduct(gen, '8904', `${name} (loose)`, produce, [{
      sku: `PRD-${String(i + 1).padStart(3, '0')}`, price: R(rupeesPerKg), tax: 0, barcode: null, measurementMode: 'weighted', unit: 'kg', quantityScale: 1000, priceBasisQuantity: 1000,
      quantityStep: 50, scalePlu: String(10001 + i),
    }])));
    const perishable: [string, string, number, number][] = [
      ['Milk 1 L', 'DRY-MLK', 64, 2], ['Curd 400 g', 'DRY-CRD', 45, 2], ['Eggs (dozen)', 'DRY-EGG', 96, 2], ['Paneer 200 g', 'DRY-PNR', 90, 1],
      ['Bread loaf', 'DRY-BRD', 48, 2], ['Butter 100 g', 'DRY-BTR', 58, 1], ['Cheese slices 10', 'DRY-CHS', 120, 1],
    ];
    for (const [name, sku, rupees] of perishable) products.push(makeProduct(gen, '8904', name, dairy, [{ sku, price: R(rupees), tax: 500, batchTracking: true }]));
    const plain = (name: string, cat: string, sku: string, rupees: number, tax = 500) => products.push(makeProduct(gen, '8904', name, cat, [{ sku, price: R(rupees), tax }]));
    plain('Basmati rice 1 kg', staples, 'STP-RIC', 130); plain('Toor dal 1 kg', staples, 'STP-DAL', 160); plain('Atta 5 kg', staples, 'STP-ATA', 260); plain('Sugar 1 kg', staples, 'STP-SUG', 48);
    plain('Iodised salt 1 kg', staples, 'STP-SLT', 24); plain('Cooking oil 1 L', staples, 'STP-OIL', 150, 500); plain('Ghee 500 ml', staples, 'STP-GHE', 340, 1200); plain('Pasta 500 g', staples, 'STP-PST', 95, 1200);
    plain('Tea 250 g', snacks, 'SNK-TEA', 120, 500); plain('Coffee 100 g', snacks, 'SNK-COF', 210, 1200); plain('Biscuits family pack', snacks, 'SNK-BIS', 40, 1200); plain('Potato chips', snacks, 'SNK-CHP', 20, 1200);
    plain('Cola 750 ml', snacks, 'SNK-COL', 45, 1800); plain('Fruit juice 1 L', snacks, 'SNK-JUI', 110, 1200); plain('Peanut butter', snacks, 'SNK-PNB', 250, 1200); plain('Instant noodles', snacks, 'SNK-NDL', 14, 1200);
    plain('Bath soap', household, 'HSE-SOP', 38, 1800); plain('Detergent 1 kg', household, 'HSE-DET', 210, 1800); plain('Dishwash liquid', household, 'HSE-DSH', 99, 1800); plain('Tissue roll', household, 'HSE-TIS', 30, 1200);
    const store: Store = { id: gen(), name: 'Green Basket Grocers', code: 'GREENB', address: '27 Jayanagar 4th Block, Bengaluru', timezone: 'Asia/Kolkata', active: true };
    const registers: Register[] = ['Checkout 1', 'Checkout 2', 'Scale lane'].map((name) => ({ id: gen(), storeId: store.id, name, active: true }));
    const team = makeTeam(gen, [store.id], { manager: 'Lakshmi', cashier: 'Ravi' });
    const customers = makeCustomers(gen, now, 8);

    // Eleven dated lots on packaged perishables only: weighted items cannot be batch tracked.
    const lotsPerVariant = perishable.map(([, , , lots]) => lots);
    const expiryDays = [2, 3, 4, 6, 9, 12, 15, 21, 28, 35, 40];
    const batched = products.filter((p) => p.variants[0]!.batchTracking);
    const inventoryBatches: InventoryBatch[] = [];
    let n = 0;
    batched.forEach((p, i) => {
      for (let k = 0; k < lotsPerVariant[i]!; k++) {
        const expiry = expiryDays[n++]!;
        inventoryBatches.push({
          id: gen(), storeId: store.id, variantId: p.variants[0]!.id, batchNumber: `L${String(expiry).padStart(2, '0')}-${p.variants[0]!.sku.slice(-3)}`,
          expiryAt: new Date(dayStart(now) + expiry * DAY_MS).toISOString(), quantity: rng.int(12, 36), status: 'active', note: null,
          receivedAt: new Date(dayStart(now) - 2 * DAY_MS).toISOString(),
        });
      }
    });
    const inventory = stockRows(rng, products, [store.id], [20, 120]);
    for (const row of inventory) {
      const v = products.flatMap((p) => p.variants).find((x) => x.id === row.variantId)!;
      if (v.measurementMode === 'weighted') row.onHand = rng.int(15, 60) * 1000;
      if (v.batchTracking) row.onHand = inventoryBatches.filter((b) => b.variantId === v.id).reduce((s, b) => s + b.quantity, 0);
      row.totalCostMinor = row.onHand * (v.costMinor ?? 0) / (v.measurementMode === 'weighted' ? 1000 : 1);
      row.totalCostMinor = Math.round(row.totalCostMinor);
    }

    const weighted = products.filter((p) => p.variants[0]!.measurementMode === 'weighted').map((p) => p.variants[0]!);
    const packaged = products.filter((p) => p.variants[0]!.measurementMode !== 'weighted').map((p) => p.variants[0]!);
    const orders = generateOrders({
      rng, now: historyEnd(now), count: 342, days: 90, stores: [store], registers, products, customers, cashiers: ['Ravi', 'Lakshmi'], orgCurrency: 'INR', returnRate: 0.06,
      tenderMix: [[['cash'], 3], [['manual_upi'], 5], [['external_card'], 2]],
      basket: (r) => Array.from({ length: r.int(2, 5) }, () => r.next() < 0.5
        ? { variantId: r.pick(weighted).id, quantity: 50 * r.int(2, 30) }
        : { variantId: r.pick(packaged).id, quantity: r.int(1, 3) }),
    });
    return {
      org: makeOrg('Green Basket Grocers', { defaultTaxRateBps: 500 }), stores: [store], registers, team, categories: cats, products, customers, orders,
      serialItems: [], inventoryBatches, bundles: [], inventory,
    };
  },
};

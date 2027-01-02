import type { BundleDefinition, Product, Register, Store } from '../../types';
import { generateOrders } from './orders';
import { historyEnd, idGen, makeCategories, makeCustomers, makeOrg, makeProduct, makeTeam, stockRows } from './kit';
import { mulberry32 } from './rng';
import type { DemoProfile } from './types';

const R = (rupees: number) => rupees * 100;

export const toysProfile: DemoProfile = {
  slug: 'toys',
  checklist: [
    'Scan or tap "Birthday party kit": one price, and its parts leave stock',
    'Add "Gift wrapping (service)" to any sale: a service line with no stock',
    'Open Orders, pick a bundle sale and start a return: components go back on the shelf',
  ],
  build(now) {
    const gen = idGen(3), rng = mulberry32(214);
    const cats = makeCategories(gen, ['Building sets', 'Soft toys', 'Games & puzzles', 'Outdoor', 'Party & gifting']);
    const [building, soft, games, outdoor, party] = cats.map((c) => c.id) as [string, string, string, string, string];
    const tax = 1200;
    const p = (name: string, cat: string, sku: string, rupees: number, extra: Record<string, unknown> = {}) => makeProduct(gen, '8903', name, cat, [{ sku, price: R(rupees), tax, ...extra }]);
    const teddy = makeProduct(gen, '8903', 'Teddy bear (30 cm)', soft, [{ name: 'Brown', sku: 'TED-30-BR', price: R(599), tax }, { name: 'Cream', sku: 'TED-30-CR', price: R(599), tax }]);
    const products: Product[] = [
      p('Brick builder set 500 pcs', building, 'BLD-500', 1499), p('Mini brick car', building, 'BLD-CAR', 399), p('Castle blocks', building, 'BLD-CST', 2299),
      p('Wooden blocks 100 pcs', building, 'BLD-WOD', 899), p('Magnetic tiles 40 pcs', building, 'BLD-MAG', 2499),
      teddy, p('Giant teddy (90 cm)', soft, 'TED-90', 2499), p('Plush dino', soft, 'PLS-DNO', 699), p('Bunny plush', soft, 'PLS-BUN', 549), p('Story-time owl', soft, 'PLS-OWL', 799),
      p('Jigsaw 100 pcs', games, 'GAM-J100', 349), p('Jigsaw 500 pcs', games, 'GAM-J500', 699), p('Memory match cards', games, 'GAM-MEM', 299), p('Family board game', games, 'GAM-FAM', 1299),
      p('Chess set (wood)', games, 'GAM-CHS', 999), p('Science kit: volcano', games, 'SCI-VOL', 899), p('Science kit: crystals', games, 'SCI-CRY', 799),
      p('Kite', outdoor, 'OUT-KIT', 249), p('Bubble gun', outdoor, 'OUT-BUB', 399), p('Skipping rope', outdoor, 'OUT-ROP', 199), p('Football (size 4)', outdoor, 'OUT-FTB', 599), p('Frisbee', outdoor, 'OUT-FRB', 249),
      p('Party hats (10)', party, 'PRT-HAT', 149), p('Balloon pack (50)', party, 'PRT-BAL', 199), p('Gift bag (medium)', party, 'PRT-BAG', 99), p('Greeting card', party, 'PRT-CRD', 79),
      p('Storybook: fables', party, 'BK-FAB', 349), p('Storybook: animals', party, 'BK-ANI', 299), p('Night light moon', party, 'PRT-NLT', 699),
      makeProduct(gen, '8903', 'Gift wrapping (service)', party, [{ sku: 'SVC-WRAP', price: R(49), tax: 1800, trackStock: false }], 'Wrapped at the till with ribbon and a tag.'),
    ];
    const byName = (n: string) => products.find((x) => x.name === n)!.variants[0]!;
    const bundleSpecs: { name: string; sku: string; rupees: number; parts: [string, number][] }[] = [
      { name: 'Birthday party kit', sku: 'BND-PARTY', rupees: 449, parts: [['Party hats (10)', 1], ['Balloon pack (50)', 1], ['Gift bag (medium)', 2], ['Greeting card', 1]] },
      { name: 'Starter science kit', sku: 'BND-SCI', rupees: 1499, parts: [['Science kit: volcano', 1], ['Science kit: crystals', 1]] },
      { name: 'Bedtime story set', sku: 'BND-BED', rupees: 1499, parts: [['Storybook: fables', 1], ['Night light moon', 1], ['Plush dino', 1]] },
      { name: "Builder's duo", sku: 'BND-DUO', rupees: 1699, parts: [['Brick builder set 500 pcs', 1], ['Mini brick car', 1]] },
    ];
    const bundles: BundleDefinition[] = [];
    for (const b of bundleSpecs) {
      const prod = makeProduct(gen, '8903', b.name, party, [{ sku: b.sku, price: R(b.rupees), tax, trackStock: false, isBundle: true }]);
      products.push(prod);
      bundles.push({
        variantId: prod.variants[0]!.id, productName: b.name, variantName: 'Default', sku: b.sku, priceMinor: R(b.rupees),
        components: b.parts.map(([n, quantity]) => { const v = byName(n); return { variantId: v.id, productName: n, variantName: 'Default', sku: v.sku, quantity }; }),
      });
    }
    const store: Store = { id: gen(), name: 'Tinker Town Toys', code: 'TINKER', address: '14 Linking Road, Mumbai', timezone: 'Asia/Kolkata', active: true };
    const registers: Register[] = [{ id: gen(), storeId: store.id, name: 'Toy counter', active: true }, { id: gen(), storeId: store.id, name: 'Gift desk', active: true }];
    const team = makeTeam(gen, [store.id], { manager: 'Nisha', cashier: 'Kabir' });
    const customers = makeCustomers(gen, now, 6);
    const plain = products.filter((x) => x.variants[0]!.trackStock && !x.variants[0]!.isBundle).flatMap((x) => x.variants);
    const wrap = byName('Gift wrapping (service)');
    const orders = generateOrders({
      rng, now: historyEnd(now), count: 214, days: 90, stores: [store], registers, products, customers, cashiers: ['Kabir', 'Nisha'], orgCurrency: 'INR', returnRate: 0.06,
      tenderMix: [[['cash'], 3], [['manual_upi'], 4], [['external_card'], 3]], bundles,
      basket: (r) => {
        const lines = Array.from({ length: r.int(1, 3) }, () => ({ variantId: r.pick(plain).id, quantity: r.int(1, 2) }));
        if (r.next() < 0.18) lines.push({ variantId: r.pick(bundles).variantId, quantity: 1 });
        if (r.next() < 0.14) lines.push({ variantId: wrap.id, quantity: 1 });
        return lines;
      },
    });
    return {
      org: makeOrg('Tinker Town Toys'), stores: [store], registers, team, categories: cats, products, customers, orders, serialItems: [], inventoryBatches: [], bundles,
      inventory: stockRows(rng, products, [store.id], [8, 40]),
    };
  },
};

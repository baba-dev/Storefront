import type { Product, Register, Store } from '../../types';
import { generateOrders } from './orders';
import { historyEnd, idGen, makeCategories, makeCustomers, makeOrg, makeProduct, makeTeam, stockRows } from './kit';
import { mulberry32 } from './rng';
import type { DemoProfile } from './types';

const R = (rupees: number) => rupees * 100;

export const mallProfile: DemoProfile = {
  slug: 'mall',
  checklist: [
    'Switch store from the top bar: Fashion Floor, Food Court Kiosk and Beauty Bar each have their own till',
    'Ring up a shirt and pay half in cash, half by UPI (split payment)',
    'Open Reports and compare the three stores',
  ],
  build(now) {
    const gen = idGen(5), rng = mulberry32(419);
    const cats = makeCategories(gen, ['Apparel', 'Footwear', 'Accessories', 'Food & drink', 'Beauty']);
    const [apparel, footwear, accessories, food, beauty] = cats.map((c) => c.id) as [string, string, string, string, string];
    const group = (cat: string, items: [string, string, number][], tax: number): Product[] =>
      items.map(([name, sku, rupees]) => makeProduct(gen, '8905', name, cat, [{ sku, price: R(rupees), tax }]));
    const fashion = [
      ...group(apparel, [['Cotton shirt', 'APP-SHT', 1299], ['Slim jeans', 'APP-JNS', 1999], ['Summer dress', 'APP-DRS', 2499], ['Hoodie', 'APP-HOD', 1799], ['Kurta', 'APP-KRT', 1599], ['Graphic tee', 'APP-TEE', 699], ['Formal trousers', 'APP-TRS', 1899]], 1200),
      ...group(footwear, [['Running shoes', 'FTW-RUN', 3499], ['Leather loafers', 'FTW-LOF', 2999], ['Sandals', 'FTW-SND', 999], ['Sneakers', 'FTW-SNK', 2799]], 1200),
      ...group(accessories, [['Leather belt', 'ACC-BLT', 799], ['Sunglasses', 'ACC-SUN', 1499], ['Canvas backpack', 'ACC-BAG', 1899], ['Wrist watch', 'ACC-WAT', 2999], ['Cotton scarf', 'ACC-SCF', 599]], 1800),
    ];
    const kiosk = group(food, [['Cold coffee', 'FUD-COF', 180], ['Masala chai', 'FUD-CHA', 80], ['Veg burger', 'FUD-BRG', 220], ['Paneer wrap', 'FUD-WRP', 240], ['Fries', 'FUD-FRY', 130], ['Brownie', 'FUD-BRW', 150], ['Fresh lime soda', 'FUD-LIM', 110], ['Ice cream cup', 'FUD-ICE', 120], ['Combo meal', 'FUD-CMB', 399]], 500);
    const beautyItems = group(beauty, [['Lipstick', 'BTY-LIP', 899], ['Face wash', 'BTY-FCW', 349], ['Moisturiser', 'BTY-MST', 549], ['Perfume 50 ml', 'BTY-PRF', 1799], ['Nail polish', 'BTY-NLP', 249], ['Hair serum', 'BTY-SRM', 699], ['Sunscreen SPF 50', 'BTY-SUN', 499], ['Gift hamper', 'BTY-HMP', 1999]], 1800);
    const products = [...fashion, ...kiosk, ...beautyItems];
    const mk = (name: string, code: string, address: string): Store => ({ id: gen(), name, code, address, timezone: 'Asia/Kolkata', active: true });
    const stores = [
      mk('Orchid Square: Fashion Floor', 'ORCHF', 'Level 2, Orchid Square Mall, Pune'),
      mk('Orchid Square: Food Court Kiosk', 'ORCHK', 'Level 3 Food Court, Orchid Square Mall, Pune'),
      mk('Orchid Square: Beauty Bar', 'ORCHB', 'Level 1, Orchid Square Mall, Pune'),
    ] as [Store, Store, Store];
    const registers: Register[] = stores.flatMap((s, i) => [
      { id: gen(), storeId: s.id, name: 'Till 1', active: true },
      ...(i === 0 ? [{ id: gen(), storeId: s.id, name: 'Till 2', active: true }] : []),
    ]);
    const team = makeTeam(gen, stores.map((s) => s.id), { manager: 'Farah', cashier: 'Arjun' });
    const customers = makeCustomers(gen, now, 8);
    const range: Record<string, Product[]> = { [stores[0].id]: fashion, [stores[1].id]: kiosk, [stores[2].id]: beautyItems };
    const cheap = (list: Product[]) => list.map((p) => p.variants[0]!);
    const orders = generateOrders({
      rng, now: historyEnd(now), count: 419, days: 90, stores, registers, products, customers, cashiers: ['Arjun', 'Farah'], orgCurrency: 'INR', returnRate: 0.06,
      tenderMix: [
        [['cash'], 2], [['manual_upi'], 3], [['external_card'], 2],
        [['cash', 'manual_upi'], 2], [['manual_upi', 'external_card'], 2], [['cash', 'external_card'], 1],
      ],
      basket: (r, store) => {
        const pool = cheap(range[store.id]!);
        return Array.from({ length: store.id === stores[1].id ? r.int(1, 4) : r.int(1, 3) }, () => ({ variantId: r.pick(pool).id, quantity: r.int(1, 2) }));
      },
    });
    return {
      org: makeOrg('Orchid Square Mall'), stores, registers, team, categories: cats, products, customers, orders, serialItems: [], inventoryBatches: [], bundles: [],
      inventory: stockRows(rng, products, stores.map((s) => s.id), [10, 45]),
    };
  },
};

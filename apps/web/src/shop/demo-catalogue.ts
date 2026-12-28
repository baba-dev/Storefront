import type { ShopCategory, ShopConfig, ShopProduct, ShopStockState } from '@storefront/contracts';

/**
 * Static, entirely fictional catalogue for the demo shop. It lives in the shop directory (and is only loaded on /shop/demo/*)
 * so the public shop never imports register code. Names and prices match the merchant app's toys demo by value, but nothing
 * is imported from it. Money is integer minor units (paise).
 */
const id = (kind: number, n: number) => `de0a0000-0000-4000-8000-${String(kind * 1000 + n).padStart(12, '0')}`;

export const DEMO_SHOP_NAME = 'Tinker Town Toys (demo)';

export const DEMO_CATEGORIES: ShopCategory[] = [
  { id: id(1, 1), name: 'Building sets' },
  { id: id(1, 2), name: 'Soft toys' },
  { id: id(1, 3), name: 'Games & puzzles' },
];
const [BUILDING, SOFT, GAMES] = DEMO_CATEGORIES.map((c) => c.id) as [string, string, string];

export const DEMO_CONFIG: ShopConfig = {
  name: DEMO_SHOP_NAME,
  currency: 'INR',
  deliveryFeeMinor: 4900,
  freeDeliveryOverMinor: 150000,
  pickupEnabled: true,
  codEnabled: true,
  upiEnabled: true,
  heroTitle: 'Big ideas for small hands', heroTagline: 'A made-up toy shop, so you can try everything without buying anything.',
  contactText: 'This is a demonstration shop with made-up products. Nobody is behind this page, so nothing you do here will be read or answered.',
  policyText: 'Demo shop. Nothing on this site can be ordered, and no payment is ever needed.',
};

type V = { name?: string; priceMinor: number; stock?: ShopStockState; sellable?: boolean };
let n = 0;
function product(name: string, categoryId: string, description: string, variants: V[], featured = false): ShopProduct {
  const pn = ++n;
  const vs = variants.map((v, i) => ({
    id: id(3, pn * 10 + i), name: v.name ?? 'Default', priceMinor: v.priceMinor, taxMode: 'inclusive' as const, taxRateBps: 1200,
    stock: v.stock ?? ('in_stock' as ShopStockState), sellable: v.sellable ?? true,
  }));
  return { id: id(2, pn), name, description, categoryId, imageUrl: null, currency: 'INR', fromPriceMinor: Math.min(...vs.map((v) => v.priceMinor)), featured, variants: vs };
}

/** Newest first: the "new" sort keeps this order. */
export const DEMO_PRODUCTS: ShopProduct[] = [
  product('Brick builder set 500 pcs', BUILDING, 'Five hundred colourful bricks in a tub, with an idea sheet for a house, a car and a crane.', [{ priceMinor: 149900 }], true),
  product('Mini brick car', BUILDING, 'A pocket-sized brick car you build in ten minutes.', [{ priceMinor: 39900, stock: 'low' }]),
  product('Castle blocks', BUILDING, 'Stackable castle walls, towers and a drawbridge. Sold out in this demo.', [{ priceMinor: 229900, stock: 'out' }]),
  product('Magnetic tiles 40 pcs', BUILDING, 'Translucent magnetic tiles for flat shapes that fold into cubes. Available in store only in this demo.', [{ priceMinor: 249900, sellable: false }]),
  product('Teddy bear (30 cm)', SOFT, 'A soft, huggable bear. Choose a colour.', [{ name: 'Brown', priceMinor: 59900 }, { name: 'Cream', priceMinor: 59900, stock: 'low' }], true),
  product('Plush dino', SOFT, 'A friendly green dinosaur with a squishy tail.', [{ priceMinor: 69900 }]),
  product('Bunny plush', SOFT, 'Long ears, soft paws and a very quiet squeak.', [{ priceMinor: 54900 }]),
  product('Giant teddy (90 cm)', SOFT, 'Almost as tall as a toddler.', [{ priceMinor: 249900 }]),
  product('Jigsaw 100 pcs', GAMES, 'A 100-piece jigsaw with a big, easy-to-hold box.', [{ priceMinor: 34900 }]),
  product('Jigsaw 500 pcs', GAMES, 'A rainy-day 500-piece jigsaw.', [{ priceMinor: 69900 }]),
  product('Memory match cards', GAMES, 'Thirty-two picture cards for a quick memory game.', [{ priceMinor: 29900 }]),
  product('Family board game', GAMES, 'A race around the board for two to five players.', [{ priceMinor: 129900 }], true),
];

/** Made up like everything else here: the demo has no sales to rank. */
export const DEMO_BEST_SELLERS: ShopProduct[] = ['Plush dino', 'Brick builder set 500 pcs', 'Jigsaw 500 pcs', 'Mini brick car']
  .map((name) => DEMO_PRODUCTS.find((p) => p.name === name)!);

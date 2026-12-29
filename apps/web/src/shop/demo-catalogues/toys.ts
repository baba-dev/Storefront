import type { OutletSpec } from './shared';

export const toys: OutletSpec = {
  ns: 0, name: 'Tinker Town Toys',
  categories: ['Building sets', 'Soft toys', 'Games & puzzles'],
  delivery: { feeMinor: 4900, freeOverMinor: 150000 },
  hero: { title: 'Big ideas for small hands', tagline: 'A made-up toy shop, so you can try everything without buying anything.' },
  bestSellers: ['PLS-DNO', 'BLD-500', 'GAM-J500', 'BLD-CAR'],
  products: [
    { name: 'Brick builder set 500 pcs', category: 'Building sets', taxBps: 1200, description: 'Five hundred colourful bricks in a tub, with an idea sheet for a house, a car and a crane.', featured: true, variants: [{ sku: 'BLD-500', priceMinor: 149900 }] },
    { name: 'Mini brick car', category: 'Building sets', taxBps: 1200, description: 'A pocket-sized brick car you build in ten minutes.', variants: [{ sku: 'BLD-CAR', priceMinor: 39900, stock: 'low' }] },
    { name: 'Castle blocks', category: 'Building sets', taxBps: 1200, description: 'Stackable castle walls, towers and a drawbridge. Sold out in this demo.', variants: [{ sku: 'BLD-CST', priceMinor: 229900, stock: 'out' }] },
    { name: 'Magnetic tiles 40 pcs', category: 'Building sets', taxBps: 1200, description: 'Translucent magnetic tiles for flat shapes that fold into cubes. Available in store only in this demo.', variants: [{ sku: 'BLD-MAG', priceMinor: 249900, sellable: false }] },
    { name: 'Teddy bear (30 cm)', category: 'Soft toys', taxBps: 1200, description: 'A soft, huggable bear. Choose a colour.', featured: true, variants: [{ name: 'Brown', sku: 'TED-30-BR', priceMinor: 59900 }, { name: 'Cream', sku: 'TED-30-CR', priceMinor: 59900, stock: 'low' }] },
    { name: 'Plush dino', category: 'Soft toys', taxBps: 1200, description: 'A friendly green dinosaur with a squishy tail.', variants: [{ sku: 'PLS-DNO', priceMinor: 69900 }] },
    { name: 'Bunny plush', category: 'Soft toys', taxBps: 1200, description: 'Long ears, soft paws and a very quiet squeak.', variants: [{ sku: 'PLS-BUN', priceMinor: 54900 }] },
    { name: 'Giant teddy (90 cm)', category: 'Soft toys', taxBps: 1200, description: 'Almost as tall as a toddler.', variants: [{ sku: 'TED-90', priceMinor: 249900 }] },
    { name: 'Jigsaw 100 pcs', category: 'Games & puzzles', taxBps: 1200, description: 'A 100-piece jigsaw with a big, easy-to-hold box.', variants: [{ sku: 'GAM-J100', priceMinor: 34900 }] },
    { name: 'Jigsaw 500 pcs', category: 'Games & puzzles', taxBps: 1200, description: 'A rainy-day 500-piece jigsaw.', variants: [{ sku: 'GAM-J500', priceMinor: 69900 }] },
    { name: 'Memory match cards', category: 'Games & puzzles', taxBps: 1200, description: 'Thirty-two picture cards for a quick memory game.', variants: [{ sku: 'GAM-MEM', priceMinor: 29900 }] },
    { name: 'Family board game', category: 'Games & puzzles', taxBps: 1200, description: 'A race around the board for two to five players.', featured: true, variants: [{ sku: 'GAM-FAM', priceMinor: 129900 }] },
  ],
};

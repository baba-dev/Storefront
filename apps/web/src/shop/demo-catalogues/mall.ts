import type { OutletSpec } from './shared';

export const mall: OutletSpec = {
  ns: 2, name: 'Orchid Square Mall',
  categories: ['Apparel', 'Footwear', 'Accessories', 'Beauty'],
  delivery: { feeMinor: 9900, freeOverMinor: 299900 },
  hero: { title: 'New season, one address', tagline: 'A made-up mall, so you can try everything on without buying anything.' },
  bestSellers: ['FTW-RUN', 'APP-SHT', 'ACC-SUN', 'BTY-LIP'],
  products: [
    { name: 'Cotton shirt', category: 'Apparel', taxBps: 1200, description: 'A breathable everyday shirt in soft cotton.', variants: [{ sku: 'APP-SHT', priceMinor: 129900 }] },
    { name: 'Slim jeans', category: 'Apparel', taxBps: 1200, description: 'Slim-cut stretch denim that keeps its shape.', variants: [{ sku: 'APP-JNS', priceMinor: 199900 }] },
    { name: 'Summer dress', category: 'Apparel', taxBps: 1200, description: 'A light, flowing dress for warm days.', featured: true, variants: [{ sku: 'APP-DRS', priceMinor: 249900 }] },
    { name: 'Hoodie', category: 'Apparel', taxBps: 1200, description: 'A warm fleece hoodie with a roomy front pocket.', variants: [{ sku: 'APP-HOD', priceMinor: 179900, stock: 'low' }] },
    { name: 'Running shoes', category: 'Footwear', taxBps: 1200, description: 'Cushioned, lightweight shoes for the daily run.', featured: true, variants: [{ sku: 'FTW-RUN', priceMinor: 349900 }] },
    { name: 'Sandals', category: 'Footwear', taxBps: 1200, description: 'Easy open sandals with a padded sole.', variants: [{ sku: 'FTW-SND', priceMinor: 99900 }] },
    { name: 'Sneakers', category: 'Footwear', taxBps: 1200, description: 'Clean everyday sneakers. Sold out in this demo.', variants: [{ sku: 'FTW-SNK', priceMinor: 279900, stock: 'out' }] },
    { name: 'Sunglasses', category: 'Accessories', taxBps: 1800, description: 'UV-protective lenses in a lightweight frame.', variants: [{ sku: 'ACC-SUN', priceMinor: 149900 }] },
    { name: 'Canvas backpack', category: 'Accessories', taxBps: 1800, description: 'A sturdy canvas pack with a padded laptop pocket.', featured: true, variants: [{ sku: 'ACC-BAG', priceMinor: 189900 }] },
    { name: 'Wrist watch', category: 'Accessories', taxBps: 1800, description: 'Try it on at the store. Available in store only in this demo.', variants: [{ sku: 'ACC-WAT', priceMinor: 299900, sellable: false }] },
    { name: 'Lipstick', category: 'Beauty', taxBps: 1800, description: 'A creamy, long-wear colour.', variants: [{ sku: 'BTY-LIP', priceMinor: 89900 }] },
    { name: 'Perfume 50 ml', category: 'Beauty', taxBps: 1800, description: 'A fresh floral scent in a 50 ml bottle.', variants: [{ sku: 'BTY-PRF', priceMinor: 179900 }] },
  ],
};

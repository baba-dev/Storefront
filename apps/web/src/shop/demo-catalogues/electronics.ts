import type { OutletSpec } from './shared';

export const electronics: OutletSpec = {
  ns: 4, name: 'Circuit City Electronics',
  categories: ['Phones', 'Computers', 'TV & audio', 'Accessories'],
  delivery: { feeMinor: 14900, freeOverMinor: 500000 },
  hero: { title: 'Good tech, plainly explained', tagline: 'A made-up electronics shop, so you can compare without buying anything.' },
  bestSellers: ['AC-CBL', 'AC-CASE', 'AC-CHG', 'AC-MOU'],
  products: [
    { name: 'Nova X1 (128 GB)', category: 'Phones', taxBps: 1800, description: 'Sold by IMEI with warranty, so it is available in store only in this demo.', variants: [{ sku: 'PH-NX1', priceMinor: 1799900, sellable: false }] },
    { name: 'Atlas S5', category: 'Phones', taxBps: 1800, description: 'Sold by IMEI with warranty, so it is available in store only in this demo.', variants: [{ sku: 'PH-AS5', priceMinor: 3499900, sellable: false }] },
    { name: 'Aero 14 laptop', category: 'Computers', taxBps: 1800, description: 'Sold by serial number with warranty, so it is available in store only in this demo.', variants: [{ sku: 'CP-A14', priceMinor: 5499900, sellable: false }] },
    { name: 'Phone starter pack', category: 'Accessories', taxBps: 1800, description: 'A bundle that is put together at the store, so it is available in store only in this demo.', variants: [{ sku: 'BND-PHN', priceMinor: 179900, sellable: false }] },
    { name: 'Phone case', category: 'Accessories', taxBps: 1800, description: 'A slim shock-absorbing case.', variants: [{ sku: 'AC-CASE', priceMinor: 49900 }] },
    { name: 'Fast charger 33 W', category: 'Accessories', taxBps: 1800, description: 'A compact 33 W wall charger with a USB-C port.', featured: true, variants: [{ sku: 'AC-CHG', priceMinor: 129900 }] },
    { name: 'Screen guard', category: 'Accessories', taxBps: 1800, description: 'Tempered glass with an easy-fit tray.', variants: [{ sku: 'AC-GRD', priceMinor: 29900, stock: 'low' }] },
    { name: 'USB-C cable', category: 'Accessories', taxBps: 1800, description: 'A braided one-metre cable for charging and data.', variants: [{ sku: 'AC-CBL', priceMinor: 39900 }] },
    { name: 'Power bank 10,000 mAh', category: 'Accessories', taxBps: 1800, description: 'A slim power bank. Sold out in this demo.', variants: [{ sku: 'AC-PWR', priceMinor: 179900, stock: 'out' }] },
    { name: 'Wireless mouse', category: 'Accessories', taxBps: 1800, description: 'A quiet, comfortable mouse with a long battery life.', variants: [{ sku: 'AC-MOU', priceMinor: 69900 }] },
    { name: 'Keyboard', category: 'Accessories', taxBps: 1800, description: 'A full-size keyboard with soft keys.', featured: true, variants: [{ sku: 'AC-KEY', priceMinor: 149900 }] },
    { name: 'Wireless earbuds', category: 'TV & audio', taxBps: 1800, description: 'True wireless earbuds with a charging case.', featured: true, variants: [{ sku: 'TV-EAR', priceMinor: 299900 }] },
    { name: 'Laptop sleeve', category: 'Accessories', taxBps: 1800, description: 'A padded sleeve that fits most 14 to 15 inch laptops.', variants: [{ sku: 'AC-SLV', priceMinor: 89900 }] },
  ],
};

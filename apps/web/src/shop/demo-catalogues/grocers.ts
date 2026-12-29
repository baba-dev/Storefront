import type { OutletSpec } from './shared';

export const grocers: OutletSpec = {
  ns: 1, name: 'Green Basket Grocers',
  categories: ['Staples', 'Snacks & drinks', 'Household', 'Fresh produce', 'Dairy & bakery'],
  delivery: { feeMinor: 3900, freeOverMinor: 99900 },
  hero: { title: 'The weekly shop, sorted', tagline: 'A made-up grocer, so you can fill a basket without spending anything.' },
  bestSellers: ['STP-ATA', 'STP-RIC', 'SNK-BIS', 'HSE-SOP'],
  products: [
    { name: 'Basmati rice 1 kg', category: 'Staples', taxBps: 500, description: 'Long-grain aged basmati that cooks up fluffy and fragrant.', featured: true, variants: [{ sku: 'STP-RIC', priceMinor: 13000 }] },
    { name: 'Toor dal 1 kg', category: 'Staples', taxBps: 500, description: 'Clean, polished split pigeon peas for everyday dal.', variants: [{ sku: 'STP-DAL', priceMinor: 16000 }] },
    { name: 'Atta 5 kg', category: 'Staples', taxBps: 500, description: 'Stone-ground whole wheat flour for soft rotis.', variants: [{ sku: 'STP-ATA', priceMinor: 26000 }] },
    { name: 'Sugar 1 kg', category: 'Staples', taxBps: 500, description: 'Fine white sugar in a resealable pack.', variants: [{ sku: 'STP-SUG', priceMinor: 4800 }] },
    { name: 'Cooking oil 1 L', category: 'Staples', taxBps: 500, description: 'Light refined oil for frying and everyday cooking.', variants: [{ sku: 'STP-OIL', priceMinor: 15000, stock: 'low' }] },
    { name: 'Tea 250 g', category: 'Snacks & drinks', taxBps: 500, description: 'Strong, aromatic CTC tea leaves.', featured: true, variants: [{ sku: 'SNK-TEA', priceMinor: 12000 }] },
    { name: 'Biscuits family pack', category: 'Snacks & drinks', taxBps: 1200, description: 'Crisp tea-time biscuits in a big family pack.', variants: [{ sku: 'SNK-BIS', priceMinor: 4000 }] },
    { name: 'Peanut butter', category: 'Snacks & drinks', taxBps: 1200, description: 'Creamy roasted peanut spread. Sold out in this demo.', variants: [{ sku: 'SNK-PNB', priceMinor: 25000, stock: 'out' }] },
    { name: 'Detergent 1 kg', category: 'Household', taxBps: 1800, description: 'Washing powder that works in cold or warm water.', featured: true, variants: [{ sku: 'HSE-DET', priceMinor: 21000 }] },
    { name: 'Bath soap', category: 'Household', taxBps: 1800, description: 'A gentle, mildly scented bar soap.', variants: [{ sku: 'HSE-SOP', priceMinor: 3800 }] },
    { name: 'Tomato (loose)', category: 'Fresh produce', taxBps: 0, description: 'Sold by weight at the store. Available in store only in this demo.', variants: [{ sku: 'PRD-001', priceMinor: 4000, sellable: false }] },
    { name: 'Milk 1 L', category: 'Dairy & bakery', taxBps: 500, description: 'Fresh dated stock, so it is sold at the store only in this demo.', variants: [{ sku: 'DRY-MLK', priceMinor: 6400, sellable: false }] },
    { name: 'Eggs (dozen)', category: 'Dairy & bakery', taxBps: 500, description: 'Fresh dated stock, so it is sold at the store only in this demo.', variants: [{ sku: 'DRY-EGG', priceMinor: 9600, sellable: false }] },
  ],
};

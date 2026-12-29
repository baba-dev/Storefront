import type { OutletSpec } from './shared';

export const pharmacy: OutletSpec = {
  ns: 3, name: 'CareWell Pharmacy',
  categories: ['First aid', 'Personal care', 'Pain & fever', 'Vitamins'],
  delivery: { feeMinor: 2900, freeOverMinor: 49900 },
  hero: { title: 'Everyday care, close by', tagline: 'A made-up pharmacy, so you can look around without ordering anything.' },
  bestSellers: ['CAR-SAN', 'CAR-MSK', 'AID-ADH', 'AID-THM'],
  products: [
    { name: 'Digital thermometer', category: 'First aid', taxBps: 1800, description: 'A quick, accurate digital thermometer with a beep.', featured: true, variants: [{ sku: 'AID-THM', priceMinor: 22000 }] },
    { name: 'Crepe bandage 10 cm', category: 'First aid', taxBps: 1200, description: 'A stretchy support bandage for sprains.', variants: [{ sku: 'AID-BND', priceMinor: 6000, stock: 'low' }] },
    { name: 'Adhesive bandages (20)', category: 'First aid', taxBps: 1200, description: 'Breathable plasters in assorted sizes.', variants: [{ sku: 'AID-ADH', priceMinor: 4500 }] },
    { name: 'Blood pressure monitor', category: 'First aid', taxBps: 1800, description: 'An upper-arm monitor with a memory for recent readings.', featured: true, variants: [{ sku: 'AID-BPM', priceMinor: 169900 }] },
    { name: 'Glucose test strips (25)', category: 'First aid', taxBps: 1200, description: 'Test strips for a home glucose meter.', variants: [{ sku: 'AID-GLU', priceMinor: 65000 }] },
    { name: 'Hand sanitiser 100 ml', category: 'Personal care', taxBps: 1800, description: 'A pocket-sized sanitiser that is gentle on skin.', featured: true, variants: [{ sku: 'CAR-SAN', priceMinor: 5500 }] },
    { name: 'Face masks (pack of 10)', category: 'Personal care', taxBps: 500, description: 'Three-layer disposable masks.', variants: [{ sku: 'CAR-MSK', priceMinor: 9000 }] },
    { name: 'Baby diapers (pack of 20)', category: 'Personal care', taxBps: 1200, description: 'Soft, absorbent diapers. Sold out in this demo.', variants: [{ sku: 'CAR-DIA', priceMinor: 34900, stock: 'out' }] },
    { name: 'Toothpaste 150 g', category: 'Personal care', taxBps: 1800, description: 'Fluoride toothpaste with a mild mint flavour.', variants: [{ sku: 'CAR-TPT', priceMinor: 9900 }] },
    { name: 'Paracetamol 500 mg (strip of 15)', category: 'Pain & fever', taxBps: 500, description: 'Dated stock is sold at the pharmacy counter only in this demo.', variants: [{ sku: 'MED-PCM', priceMinor: 3200, sellable: false }] },
    { name: 'Vitamin C 500 mg (60 tabs)', category: 'Vitamins', taxBps: 1200, description: 'Dated stock is sold at the pharmacy counter only in this demo.', variants: [{ sku: 'VIT-C60', priceMinor: 21000, sellable: false }] },
    { name: 'Multivitamin (30 tabs)', category: 'Vitamins', taxBps: 1800, description: 'Dated stock is sold at the pharmacy counter only in this demo.', variants: [{ sku: 'VIT-MUL', priceMinor: 32000, sellable: false }] },
  ],
};

export type DemoProduct = {
  id: string;
  name: string;
  sku: string;
  category: 'Electronics' | 'Accessories' | 'Lifestyle' | 'Home';
  priceMinor: number;
  stock: number;
  color: string;
  symbol: string;
};
export const products: DemoProduct[] = [
  { id: 'p1', name: 'Studio Wireless Headphones', sku: 'AUD-001', category: 'Electronics', priceMinor: 499900, stock: 24, color: 'peach', symbol: '🎧' },
  { id: 'p2', name: 'Minimalist Desk Lamp', sku: 'HOM-012', category: 'Home', priceMinor: 249900, stock: 18, color: 'lavender', symbol: '💡' },
  { id: 'p3', name: 'Everyday Canvas Tote', sku: 'LIF-008', category: 'Lifestyle', priceMinor: 89900, stock: 52, color: 'sand', symbol: '👜' },
  { id: 'p4', name: 'Smart Watch Series 4', sku: 'ELC-004', category: 'Electronics', priceMinor: 899900, stock: 9, color: 'mint', symbol: '⌚' },
  { id: 'p5', name: 'Premium Leather Wallet', sku: 'ACC-003', category: 'Accessories', priceMinor: 179900, stock: 32, color: 'pink', symbol: '👛' },
  { id: 'p6', name: 'Ceramic Coffee Mug', sku: 'HOM-009', category: 'Home', priceMinor: 69900, stock: 64, color: 'blue', symbol: '☕' },
  { id: 'p7', name: 'Portable Bluetooth Speaker', sku: 'AUD-007', category: 'Electronics', priceMinor: 329900, stock: 15, color: 'sky', symbol: '🔊' },
  { id: 'p8', name: 'Stainless Water Bottle', sku: 'LIF-014', category: 'Lifestyle', priceMinor: 119900, stock: 41, color: 'green', symbol: '🍶' },
  { id: 'p9', name: 'Braided USB-C Cable', sku: 'ACC-016', category: 'Accessories', priceMinor: 49900, stock: 88, color: 'lavender', symbol: '🔌' },
  { id: 'p10', name: 'Wireless Charging Stand', sku: 'ELC-020', category: 'Electronics', priceMinor: 169900, stock: 7, color: 'sand', symbol: '⚡' },
  { id: 'p11', name: 'Scented Soy Candle', sku: 'HOM-026', category: 'Home', priceMinor: 99900, stock: 27, color: 'peach', symbol: '🕯️' },
  { id: 'p12', name: 'Classic Notebook Set', sku: 'LIF-011', category: 'Lifestyle', priceMinor: 74900, stock: 58, color: 'mint', symbol: '📓' },
];
export const demoOrders = [
  { id: '#SF-1048', customer: 'Walk-in customer', time: 'Today, 11:42 AM', totalMinor: 499900, status: 'Completed', method: 'Cash' },
  { id: '#SF-1047', customer: 'Aarav Sharma', time: 'Today, 11:18 AM', totalMinor: 289800, status: 'Completed', method: 'Card' },
  { id: '#SF-1046', customer: 'Walk-in customer', time: 'Today, 10:56 AM', totalMinor: 169900, status: 'Completed', method: 'UPI' },
  { id: '#SF-1045', customer: 'Priya Mehta', time: 'Yesterday, 5:23 PM', totalMinor: 899900, status: 'Completed', method: 'Card' },
];

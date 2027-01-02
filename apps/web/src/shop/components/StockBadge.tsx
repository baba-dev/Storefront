import type { ShopStockState } from '@storefront/contracts';

const LABEL: Record<ShopStockState, string> = { in_stock: 'In stock', low: 'Only a few left', out: 'Out of stock' };

/** Stock as a word, never a number: the exact count is the merchant's business. Colour is never the only signal. */
export function StockBadge({ stock }: { stock: ShopStockState }) {
  return <span className={`shop-stock shop-stock-${stock}`}><span className="shop-stock-dot" aria-hidden="true" />{LABEL[stock]}</span>;
}

import { X } from 'lucide-react';
import type { ProductFilters } from '../shop-api';
import { activeFilterCount } from '../filters';
import { useCategoryName, useShopConfig } from '../shop-context';
import { minorDigits } from '../../lib/money';

/** Prices in tags drop empty decimals: "₹500", but "₹499.50". */
function useShortMoney() {
  const { currency } = useShopConfig();
  const unit = 10 ** minorDigits(currency);
  return (minor: number) => new Intl.NumberFormat('en', { style: 'currency', currency, ...(minor % unit === 0 && { maximumFractionDigits: 0 }) }).format(minor / unit);
}

/** The filters that are on, each removable. */
export function FilterTags({ filters, onChange }: { filters: ProductFilters; onChange: (next: ProductFilters) => void }) {
  const money = useShortMoney();
  const category = useCategoryName(filters.category ?? null);
  const { minPrice: low, maxPrice: high } = filters;
  if (activeFilterCount(filters) === 0) return null;
  const tags: [string, Partial<ProductFilters>][] = [];
  if (filters.category) tags.push([category ?? 'Category not found', { category: undefined }]);
  if (low !== undefined || high !== undefined) {
    tags.push([low === undefined ? `Up to ${money(high!)}` : high === undefined ? `From ${money(low)}` : `${money(low)} to ${money(high)}`, { minPrice: undefined, maxPrice: undefined }]);
  }
  if (filters.inStock) tags.push(['In stock', { inStock: undefined }]);
  if (filters.featured) tags.push(['Featured', { featured: undefined }]);
  return (
    <ul className="shop-tags" aria-label="Filters on">
      {tags.map(([label, off]) => (
        <li key={label}><button type="button" className="shop-chip" aria-label={`Remove filter: ${label}`} onClick={() => onChange({ ...filters, ...off })}>{label}<X size={15} aria-hidden="true" /></button></li>
      ))}
      <li><button type="button" className="shop-link-btn shop-tags-clear" onClick={() => onChange({ q: filters.q })}>Clear all</button></li>
    </ul>
  );
}

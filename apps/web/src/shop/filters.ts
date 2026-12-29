import type { ProductFilters } from './shop-api';

const KEYS = ['q', 'category', 'minPrice', 'maxPrice', 'inStock', 'featured'] as const;

function price(raw: string | null): number | undefined {
  const n = raw && /^\d{1,15}$/.test(raw) ? Number(raw) : undefined;
  return Number.isSafeInteger(n) ? n : undefined;
}
/** The filters in a page address. Links get edited and cut short, so unreadable values are ignored and a reversed price range is swapped, as the server does. */
export function readFilters(params: URLSearchParams): ProductFilters {
  const q = params.get('q')?.trim(), category = params.get('category');
  let minPrice = price(params.get('minPrice')), maxPrice = price(params.get('maxPrice'));
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) [minPrice, maxPrice] = [maxPrice, minPrice];
  return {
    ...(q && { q }), ...(category && { category }),
    ...(minPrice !== undefined && { minPrice }), ...(maxPrice !== undefined && { maxPrice }),
    ...(params.get('inStock') === '1' && { inStock: true }), ...(params.get('featured') === '1' && { featured: true }),
  };
}
/** The same address with these filters instead; the sort order stays. */
export function writeFilters(params: URLSearchParams, next: ProductFilters): URLSearchParams {
  const out = new URLSearchParams(params);
  for (const key of KEYS) {
    out.delete(key);
    const value = next[key];
    if (value !== undefined && value !== false && value !== '') out.set(key, value === true ? '1' : String(value));
  }
  return out;
}
/** How many filters are on. The search is not counted: it has its own box. */
export const activeFilterCount = (f: ProductFilters) =>
  [f.category, f.minPrice !== undefined || f.maxPrice !== undefined, f.inStock, f.featured].filter(Boolean).length;

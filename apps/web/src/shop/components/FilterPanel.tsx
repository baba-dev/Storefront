import { useEffect, useId, useState, type FormEvent } from 'react';
import type { ShopCategory, ShopFacets } from '@storefront/contracts';
import { minorDigits, parseMajor } from '../../lib/money';
import type { ProductFilters } from '../shop-api';
import { useFeaturedProducts, useShopConfig, useShopMoney } from '../shop-context';

const Count = ({ n }: { n: number | undefined }) => (n === undefined ? null : <> <span className="shop-filter-count">{n}</span></>);

function PriceRange({ filters, facets, onChange }: { filters: ProductFilters; facets?: ShopFacets; onChange: (next: ProductFilters) => void }) {
  const { currency } = useShopConfig();
  const money = useShopMoney();
  const errorId = useId();
  const digits = minorDigits(currency);
  const typed = (minor?: number) => (minor === undefined ? '' : String(minor / 10 ** digits));
  const [low, setLow] = useState(typed(filters.minPrice));
  const [high, setHigh] = useState(typed(filters.maxPrice));
  const [bad, setBad] = useState({ low: false, high: false });
  // The boxes follow the address when the range changes elsewhere: a removed tag, the back button, a reversed range put right.
  // One at a time: applying the lower price must not wipe a higher one still being typed.
  useEffect(() => { setLow(typed(filters.minPrice)); setBad((b) => ({ ...b, low: false })); }, [filters.minPrice]);
  useEffect(() => { setHigh(typed(filters.maxPrice)); setBad((b) => ({ ...b, high: false })); }, [filters.maxPrice]);

  const apply = (e?: FormEvent) => {
    e?.preventDefault();
    const minPrice = low.trim() ? parseMajor(low, currency) : undefined, maxPrice = high.trim() ? parseMajor(high, currency) : undefined;
    setBad({ low: minPrice === null, high: maxPrice === null });
    if (minPrice === null || maxPrice === null || (minPrice === filters.minPrice && maxPrice === filters.maxPrice)) return;
    onChange({ ...filters, minPrice, maxPrice });
  };
  const field = (label: string, value: string, set: (v: string) => void, invalid: boolean, hint?: number) => (
    <input className="shop-select" type="text" inputMode="decimal" autoComplete="off" maxLength={15} aria-label={label} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
      placeholder={hint === undefined ? undefined : typed(hint)} value={value} onChange={(e) => set(e.target.value)} />
  );
  return (
    // Applied on leaving the pair, not each box: a range being moved upwards is briefly back to front, and swapping it then would lose a price.
    <form className="shop-filter-price" onSubmit={apply} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) apply(); }}>
      {field('Lowest price', low, setLow, bad.low, facets?.priceMinMinor)}
      <span aria-hidden="true">to</span>
      {field('Highest price', high, setHigh, bad.high, facets?.priceMaxMinor)}
      <button type="submit" className="sf-sr-only" tabIndex={-1}>Apply price</button>
      {(bad.low || bad.high) && <p id={errorId} role="alert" className="shop-filter-error">Enter a price like {money(25000)}, using numbers only.</p>}
    </form>
  );
}

/** Every way to narrow the catalogue. Counts are left out when they could not be loaded; the filters work without them. */
export function FilterPanel({ filters, facets, categories, onChange }: { filters: ProductFilters; facets?: ShopFacets; categories: ShopCategory[]; onChange: (next: ProductFilters) => void }) {
  const name = useId();
  const featured = useFeaturedProducts();
  const countOf = (id: string) => facets && (facets.categories.find((c) => c.id === id)?.count ?? 0);
  const box = (label: string, on: boolean, count: number | undefined, toggle: (on: boolean) => void) => (
    <label className="shop-filter-option">
      <input type="checkbox" checked={on} disabled={count === 0 && !on} onChange={(e) => toggle(e.target.checked)} />
      <span>{label}<Count n={count} /></span>
    </label>
  );
  return (
    <div className="shop-filters">
      {categories.length > 0 && (
        <fieldset>
          <legend>Category</legend>
          <label className="shop-filter-option">
            <input type="radio" name={name} checked={!filters.category} onChange={() => onChange({ ...filters, category: undefined })} />
            <span>All categories</span>
          </label>
          {categories.map((c) => {
            const count = countOf(c.id), on = filters.category === c.id;
            return (
              <label key={c.id} className="shop-filter-option">
                <input type="radio" name={name} checked={on} disabled={count === 0 && !on} onChange={() => onChange({ ...filters, category: c.id })} />
                <span>{c.name}<Count n={count} /></span>
              </label>
            );
          })}
        </fieldset>
      )}
      <fieldset>
        <legend>Price</legend>
        <PriceRange filters={filters} facets={facets} onChange={onChange} />
      </fieldset>
      <fieldset>
        <legend>Show only</legend>
        {box('In stock only', !!filters.inStock, facets?.inStock, (inStock) => onChange({ ...filters, inStock }))}
        {(filters.featured || (featured.data?.products.length ?? 0) > 0) && box('Featured', !!filters.featured, facets?.featured, (on) => onChange({ ...filters, featured: on }))}
      </fieldset>
    </div>
  );
}

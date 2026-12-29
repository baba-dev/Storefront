import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { SlidersHorizontal } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { Dialog } from '@storefront/ui';
import { PRODUCT_SORTS, type ProductFilters, type ProductSort } from '../shop-api';
import { activeFilterCount, readFilters, writeFilters } from '../filters';
import { useShopApi, useShopCategories } from '../shop-context';
import { FilterPanel } from '../components/FilterPanel';
import { FilterTags } from '../components/FilterTags';
import { ProductGrid, ProductSkeletons } from '../components/ProductCard';
import { useMedia } from '../use-media';
import { useShopPageTitle } from '../use-page-title';

const SORT_LABEL: Record<ProductSort, string> = { new: 'Newest', price_asc: 'Price: low to high', price_desc: 'Price: high to low' };
const PAGE = 12;
const products = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

export function ProductsPage() {
  const shopApi = useShopApi();
  const [params, setParams] = useSearchParams();
  const results = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const wide = useMedia('(min-width: 1000px)');
  // The router updates the address a moment after a click. Until then the choice just made is the truth, so a tick shows at once and a second quick one builds on it.
  const [chosen, setChosen] = useState<ProductFilters | null>(null);
  useEffect(() => setChosen(null), [params]);
  const filters = chosen ?? readFilters(params);
  const rawSort = params.get('sort');
  const sort = PRODUCT_SORTS.find((s) => s === rawSort);

  const categories = useShopCategories();
  // Results are stored under the filters that asked for them, so a slow answer to an earlier choice can never show under a later one.
  // The previous results stay, dimmed, until the new ones arrive.
  const list = useInfiniteQuery({
    queryKey: ['shop', 'products', filters, sort ?? ''],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => shopApi.products({ ...filters, sort, limit: PAGE, cursor: pageParam }, signal),
    getNextPageParam: (last) => last.cursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const facets = useQuery({ queryKey: ['shop', 'facets', filters], queryFn: ({ signal }) => shopApi.facets(filters, signal), placeholderData: keepPreviousData });

  const activeCategory = categories.data?.find((c) => c.id === filters.category);
  const heading = filters.q ? `Results for \u201c${filters.q}\u201d` : activeCategory ? activeCategory.name : 'All products';
  useShopPageTitle(filters.q ? `Search: ${filters.q}` : heading);

  const change = (next: ProductFilters) => { setChosen(next); setParams(writeFilters(params, next)); };
  const setSort = (value: string) => {
    const p = writeFilters(params, filters);
    if (value) p.set('sort', value); else p.delete('sort');
    setParams(p, { replace: true });
  };

  const shown = list.data?.pages.flatMap((p) => p.products) ?? [];
  const active = activeFilterCount(filters);
  const narrowed = active > 0 || Boolean(filters.q);
  // Clearing filters keeps the search; with only a search to clear, it goes back to everything.
  const clearedQuery = active > 0 ? writeFilters(params, { q: filters.q }).toString() : '';
  const settled = list.isSuccess && !list.isPlaceholderData;
  const total = facets.isError ? undefined : facets.data?.total;
  const resultText = !settled || facets.isPlaceholderData ? '' : total === undefined ? `Showing ${products(shown.length)}`
    // After "Load more" the total is unchanged, so say how many are showing or a screen reader hears nothing.
    : (list.data?.pages.length ?? 0) > 1 ? `Showing ${shown.length} of ${products(total)}` : products(total);
  const panel = <FilterPanel filters={filters} facets={facets.isError ? undefined : facets.data} categories={categories.data ?? []} onChange={change} />;

  return (
    <section className="shop-page" aria-labelledby="shop-list-h">
      <div className="shop-list-head">
        <h1 id="shop-list-h">{heading}</h1>
        <div className="shop-sort">
          <label htmlFor="shop-sort-select">Sort by</label>
          <select id="shop-sort-select" className="shop-select" value={sort ?? ''} onChange={(e) => setSort(e.target.value)}>
            <option value="">Recommended</option>
            {PRODUCT_SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </select>
        </div>
      </div>

      <div className="shop-list">
        {wide && <aside className="shop-list-side" aria-label="Filters">{panel}</aside>}
        <div className="shop-list-main" ref={results} role="region" aria-label="Products" tabIndex={-1}>
          <div className="shop-list-bar">
            {!wide && (
              <button type="button" className="shop-btn shop-btn-ghost shop-filter-open" aria-label={active ? `Filters ${active} on` : 'Filters'} onClick={() => setFiltersOpen(true)}>
                <SlidersHorizontal size={18} aria-hidden="true" />Filters{active > 0 && ' '}{active > 0 && <span className="shop-filter-badge" aria-hidden="true">{active}</span>}
              </button>
            )}
            <p role="status" aria-label="Results" aria-live="polite" className="shop-muted shop-list-count">{resultText}</p>
          </div>
          {/* The pressed tag disappears, so focus moves to the results it changed. */}
          <FilterTags filters={filters} onChange={(next) => { change(next); results.current?.focus({ preventScroll: true }); }} />

          {list.isPending && <div aria-busy="true"><p role="status" className="sf-sr-only">Loading products</p><ProductSkeletons /></div>}

          {list.isError && (
            <div role="alert" className="shop-state">
              <h2>We could not load the products</h2>
              <p className="shop-muted">{list.error.message}</p>
              <button type="button" className="shop-btn" onClick={() => void list.refetch()}>Try again</button>
            </div>
          )}

          {list.isSuccess && shown.length === 0 && (
            <div className="shop-state">
              <h2>No products match{narrowed ? ' your search' : ' yet'}</h2>
              <p className="shop-muted">{narrowed ? 'Try a different word or clear the filters to see everything.' : 'Please check back soon.'}</p>
              {narrowed && <Link className="shop-btn" to={'/products' + (clearedQuery && '?' + clearedQuery)}>Clear filters</Link>}
            </div>
          )}

          {shown.length > 0 && (
            <div className={list.isPlaceholderData ? 'shop-stale' : undefined} aria-busy={list.isPlaceholderData}>
              <ProductGrid products={shown} />
              {list.hasNextPage && !list.isPlaceholderData && (
                <div className="shop-more">
                  <button type="button" className="shop-btn shop-btn-ghost" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                    {list.isFetchingNextPage ? 'Loading\u2026' : 'Load more'}
                  </button>
                </div>
              )}
              {list.isFetchNextPageError && (
                <p role="alert" className="shop-muted shop-center">We could not load more. <button type="button" className="shop-link-btn" onClick={() => void list.fetchNextPage()}>Try again</button></p>
              )}
            </div>
          )}
        </div>
      </div>

      <Dialog open={filtersOpen && !wide} onClose={() => setFiltersOpen(false)} title="Filters" sheet
        footer={<button type="button" className="shop-btn" onClick={() => setFiltersOpen(false)}>{total === undefined ? 'Show products' : `Show ${products(total)}`}</button>}>
        {panel}
      </Dialog>
    </section>
  );
}

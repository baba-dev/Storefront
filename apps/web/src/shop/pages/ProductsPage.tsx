import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { PRODUCT_SORTS, type ProductSort } from '../shop-api';
import { useShopApi } from '../shop-context';
import { ProductGrid, ProductSkeletons } from '../components/ProductCard';
import { useShopPageTitle } from '../use-page-title';

const SORT_LABEL: Record<ProductSort, string> = { new: 'Newest', price_asc: 'Price: low to high', price_desc: 'Price: high to low' };
const PAGE = 12;

export function ProductsPage() {
  const shopApi = useShopApi();
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const category = params.get('category') ?? '';
  const rawSort = params.get('sort');
  const sort = PRODUCT_SORTS.find((s) => s === rawSort);

  const categories = useQuery({ queryKey: ['shop', 'categories'], queryFn: ({ signal }) => shopApi.categories(signal) });
  const list = useInfiniteQuery({
    queryKey: ['shop', 'products', { q, category, sort: sort ?? '' }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => shopApi.products({ q: q || undefined, category: category || undefined, sort, limit: PAGE, cursor: pageParam }, signal),
    getNextPageParam: (last) => last.cursor ?? undefined,
  });

  const activeCategory = categories.data?.find((c) => c.id === category);
  useShopPageTitle(q ? `Search: ${q}` : activeCategory ? activeCategory.name : 'All products');

  const hrefFor = (next: { category?: string }) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (next.category) p.set('category', next.category);
    if (sort) p.set('sort', sort);
    const qs = p.toString();
    return '/products' + (qs ? '?' + qs : '');
  };
  const setSort = (value: string) => {
    const p = new URLSearchParams(params);
    if (value) p.set('sort', value); else p.delete('sort');
    setParams(p, { replace: true });
  };

  const products = list.data?.pages.flatMap((p) => p.products) ?? [];
  const filtered = Boolean(q || category);
  const heading = q ? `Results for \u201c${q}\u201d` : activeCategory ? activeCategory.name : 'All products';

  return (
    <section className="shop-page" aria-labelledby="shop-list-h">
      <div className="shop-list-head">
        <h1 id="shop-list-h">{heading}</h1>
        <div className="shop-sort">
          <label htmlFor="shop-sort-select">Sort by</label>
          <select id="shop-sort-select" className="shop-select" value={sort ?? ''} onChange={(e) => setSort(e.target.value)}>
            <option value="">Featured</option>
            {PRODUCT_SORTS.map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </select>
        </div>
      </div>

      {(categories.data?.length ?? 0) > 0 && (
        <nav aria-label="Categories" className="shop-chips">
          <Link to={hrefFor({})} className="shop-chip" aria-current={category ? undefined : 'true'}>All</Link>
          {categories.data!.map((c) => (
            <Link key={c.id} to={hrefFor({ category: c.id })} className="shop-chip" aria-current={c.id === category ? 'true' : undefined}>{c.name}</Link>
          ))}
        </nav>
      )}

      {list.isPending && <div aria-busy="true"><p role="status" className="sf-sr-only">Loading products</p><ProductSkeletons /></div>}

      {list.isError && (
        <div role="alert" className="shop-state">
          <h2>We could not load the products</h2>
          <p className="shop-muted">{list.error.message}</p>
          <button type="button" className="shop-btn" onClick={() => void list.refetch()}>Try again</button>
        </div>
      )}

      {list.isSuccess && products.length === 0 && (
        <div className="shop-state">
          <h2>No products match{filtered ? ' your search' : ' yet'}</h2>
          <p className="shop-muted">{filtered ? 'Try a different word or clear the filters to see everything.' : 'Please check back soon.'}</p>
          {filtered && <Link className="shop-btn" to="/products">Clear filters</Link>}
        </div>
      )}

      {products.length > 0 && (
        <>
          <p className="sf-sr-only" role="status" aria-live="polite">{`Showing ${products.length} ${products.length === 1 ? 'product' : 'products'}`}</p>
          <ProductGrid products={products} />
          {list.hasNextPage && (
            <div className="shop-more">
              <button type="button" className="shop-btn shop-btn-ghost" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                {list.isFetchingNextPage ? 'Loading\u2026' : 'Load more'}
              </button>
            </div>
          )}
          {list.isFetchNextPageError && (
            <p role="alert" className="shop-muted shop-center">We could not load more. <button type="button" className="shop-link-btn" onClick={() => void list.fetchNextPage()}>Try again</button></p>
          )}
        </>
      )}
    </section>
  );
}

import { useShopPageTitle } from '../use-page-title';

/** PLACEHOLDER: Task 10 replaces this page. It exists so the route table and shell are complete. */
export function ProductsPagePlaceholder() {
  useShopPageTitle('All toys');
  return (
    <section className="shop-page" data-placeholder="ProductsPage">
      <h1>All toys</h1>
      <p className="shop-muted">This page is not built yet.</p>
    </section>
  );
}

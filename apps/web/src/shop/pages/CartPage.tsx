import { useShopPageTitle } from '../use-page-title';

/** PLACEHOLDER: Task 11 replaces this page. It exists so the route table and shell are complete. */
export function CartPagePlaceholder() {
  useShopPageTitle('Your cart');
  return (
    <section className="shop-page" data-placeholder="CartPage">
      <h1>Your cart</h1>
      <p className="shop-muted">This page is not built yet.</p>
    </section>
  );
}

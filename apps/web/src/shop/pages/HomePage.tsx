import { useShopPageTitle } from '../use-page-title';

/** PLACEHOLDER: Task 10 replaces this page. It exists so the route table and shell are complete. */
export function HomePagePlaceholder() {
  useShopPageTitle('Home');
  return (
    <section className="shop-page" data-placeholder="HomePage">
      <h1>Home</h1>
      <p className="shop-muted">This page is not built yet.</p>
    </section>
  );
}

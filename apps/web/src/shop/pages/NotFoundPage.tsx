import { Link } from 'react-router';
import { useShopPageTitle } from '../use-page-title';

export function NotFoundPage() {
  useShopPageTitle('Page not found');
  return (
    <section className="shop-page shop-center">
      <h1>We could not find that page</h1>
      <p className="shop-muted">The link may be old or mistyped.</p>
      <Link className="shop-btn" to="/products">Browse the shop</Link>
    </section>
  );
}

import { Link } from 'react-router';
import { cartCount, useCart } from '../cart';
import { CartLineRow } from '../components/CartLineRow';
import { OrderEstimateBox } from '../components/OrderEstimate';
import { estimateOrder } from '../pricing';
import { useShopConfig, useShopMoney } from '../shop-context';
import { blocking, useCartItems } from '../use-cart-items';
import { useShopPageTitle } from '../use-page-title';

export function CartPage() {
  useShopPageTitle('Your cart');
  const config = useShopConfig();
  const money = useShopMoney();
  const lines = useCart((s) => s.lines);
  const { items, loading, failed, refetch } = useCartItems(lines);

  if (!lines.length) {
    return (
      <section className="shop-page" aria-labelledby="cart-h">
        <h1 id="cart-h">Your cart</h1>
        <div className="shop-state">
          <p><strong>Your cart is empty.</strong></p>
          <p className="shop-muted">Add something you like and it will wait for you here.</p>
          <Link to="/products" className="shop-btn">Browse products</Link>
        </div>
      </section>
    );
  }

  const bad = blocking(items);
  const ready = !loading && !failed && bad.length === 0;
  const estimate = estimateOrder(
    items.flatMap((i) => (i.variant && i.state === 'ok' ? [{ priceMinor: i.variant.priceMinor, quantity: i.line.quantity, taxMode: i.variant.taxMode, taxRateBps: i.variant.taxRateBps }] : [])),
    config, 'delivery',
  );
  const count = cartCount(lines);

  return (
    <section className="shop-page shop-cart shop-has-bar" aria-labelledby="cart-h">
      <div className="shop-list-head"><h1 id="cart-h">Your cart</h1><p className="shop-muted">{count} {count === 1 ? 'item' : 'items'}</p></div>
      {failed && (
        <div className="shop-banner is-bad" role="alert">
          <p>We could not load the latest prices and stock. Check your connection.</p>
          <button type="button" className="shop-btn shop-btn-ghost" onClick={refetch}>Try again</button>
        </div>
      )}
      {!failed && bad.length > 0 && !loading && (
        <div className="shop-banner is-bad" role="alert"><p>{bad.length === 1 ? 'One item in your cart can no longer be ordered.' : `${bad.length} items in your cart can no longer be ordered.`} Remove {bad.length === 1 ? 'it' : 'them'} to continue.</p></div>
      )}
      <div className="shop-cart-grid">
        <ul className="shop-lines" aria-busy={loading || undefined}>
          {items.map((item) => <CartLineRow key={item.line.variantId} item={item} />)}
          <li className="shop-lines-foot"><Link to="/products" className="shop-link">Continue shopping</Link></li>
        </ul>
        <aside className="shop-summary" aria-label="Order summary">
          {loading ? <p className="shop-loading"><span className="shop-spinner" aria-hidden="true" />Checking prices…</p> : (
            <OrderEstimateBox estimate={estimate} delivery="delivery" />
          )}
          <div className="shop-summary-actions">
            <p className="shop-sticky-total" aria-hidden="true"><span>Est. total</span><strong>{money(estimate.totalMinor)}</strong></p>
            {ready
              ? <Link to="/checkout" className="shop-btn shop-btn-block">Checkout</Link>
              : <button type="button" className="shop-btn shop-btn-block" aria-disabled="true" aria-describedby="cart-blocked">Checkout</button>}
            {!ready && <p id="cart-blocked" className="shop-muted shop-fine">{loading ? 'Checking your items.' : failed ? 'Reload prices to continue.' : 'Remove the unavailable items to continue.'}</p>}
          </div>
        </aside>
      </div>
    </section>
  );
}

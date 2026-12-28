import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ProductGrid, ProductSkeletons } from '../components/ProductCard';
import { useIsDemoShop, useShopApi, useShopConfig, useShopMoney } from '../shop-context';
import { useShopPageTitle } from '../use-page-title';

const TINTS = ['brand', 'info', 'success', 'warn'] as const;

export function HomePage() {
  const shopApi = useShopApi();
  const config = useShopConfig();
  const money = useShopMoney();
  const demo = useIsDemoShop();
  useShopPageTitle('Home');
  const categories = useQuery({ queryKey: ['shop', 'categories'], queryFn: ({ signal }) => shopApi.categories(signal) });
  const arrivals = useQuery({ queryKey: ['shop', 'products', 'home-new'], queryFn: ({ signal }) => shopApi.products({ sort: 'new', limit: 8 }, signal) });

  // Only facts the merchant has actually configured; nothing promotional is invented here.
  const facts: string[] = [];
  // The demo config enables every method so the demo checkout can show them, but the demo takes no payment: say nothing about paying.
  if (config.upiEnabled && !demo) facts.push('Pay by UPI');
  if (config.codEnabled && !demo) facts.push('Cash on delivery');
  if (config.pickupEnabled) facts.push('Pick up in store');
  if (config.freeDeliveryOverMinor != null) facts.push(`Free delivery over ${money(config.freeDeliveryOverMinor)}`);
  const showStrip = Boolean(config.policyText) || facts.length > 0;

  return (
    <div className="shop-page shop-home">
      <section className="shop-hero" aria-labelledby="shop-hero-h">
        <p className="shop-eyebrow">Welcome to</p>
        <h1 id="shop-hero-h">{config.name}</h1>
        {config.contactText && <p className="shop-prose shop-hero-text">{config.contactText}</p>}
        <Link to="/products" className="shop-btn">Shop all products</Link>
        {/* Decorative: the same storefront illustration the merchant app uses, from the shared static artwork. */}
        <div className="shop-hero-scene" aria-hidden="true"><span className="shop-hero-orbit" /><img src="/artwork/shopfront-v1.webp" width="1200" height="800" alt="" decoding="async" /></div>
      </section>

      {(categories.data?.length ?? 0) > 0 && (
        <section aria-labelledby="shop-cats-h">
          <h2 id="shop-cats-h" className="shop-section-h">Shop by category</h2>
          <ul className="shop-tiles">
            {categories.data!.map((c, i) => (
              <li key={c.id}>
                <Link to={`/products?category=${c.id}`} className={`shop-tile shop-tint-${TINTS[i % TINTS.length]}`}>
                  <span className="shop-tile-mark" aria-hidden="true">{c.name.trim().charAt(0).toUpperCase()}</span>
                  <span className="shop-tile-name">{c.name}</span>
                  <span className="shop-tile-go" aria-hidden="true">&rarr;</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="shop-new-h">
        <div className="shop-section-row">
          <h2 id="shop-new-h" className="shop-section-h">New arrivals</h2>
          <Link to="/products?sort=new" className="shop-link">See all</Link>
        </div>
        {arrivals.isPending && <div aria-busy="true"><p role="status" className="sf-sr-only">Loading new arrivals</p><ProductSkeletons count={4} /></div>}
        {arrivals.isError && (
          <div role="alert" className="shop-state">
            <p className="shop-muted">We could not load new arrivals.</p>
            <button type="button" className="shop-btn" onClick={() => void arrivals.refetch()}>Try again</button>
          </div>
        )}
        {arrivals.isSuccess && arrivals.data.products.length === 0 && <p className="shop-muted">Products will appear here soon.</p>}
        {arrivals.isSuccess && arrivals.data.products.length > 0 && <ProductGrid products={arrivals.data.products} />}
      </section>

      {showStrip && (
        <section className="shop-strip" aria-labelledby="shop-know-h">
          <h2 id="shop-know-h" className="shop-section-h">Good to know</h2>
          {facts.length > 0 && <ul className="shop-facts">{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
          {config.policyText && <p className="shop-prose">{config.policyText}</p>}
        </section>
      )}
    </div>
  );
}

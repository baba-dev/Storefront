import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import type { ShopProduct, ShopVariant } from '@storefront/contracts';
import { StorefrontApiError } from '../../lib/api';
import { AddToCart } from '../components/AddToCart';
import { ProductImage } from '../components/ProductCard';
import { StockBadge } from '../components/StockBadge';
import { addsTax, includesTax } from '../components/price';
import { MAX_QTY } from '../cart';
import { estimateLine } from '../pricing';
import { useShopApi, useShopCategories, useShopMoney } from '../shop-context';
import { useShopPageTitle } from '../use-page-title';

function Gallery({ images, alt, category }: { images: string[]; alt: string; category: string | null }) {
  const [index, setIndex] = useState(0);
  const current = images[Math.min(index, images.length - 1)] ?? null;
  return (
    <div className="shop-gallery">
      <div className="shop-gallery-main"><ProductImage src={current} alt={alt} size={800} category={category} eager /></div>
      {images.length > 1 && (
        <ul className="shop-thumbs" aria-label="Product images">
          {images.map((src, i) => (
            <li key={src}>
              <button type="button" className="shop-thumb" aria-label={`Show image ${i + 1} of ${images.length}`} aria-pressed={i === index} onClick={() => setIndex(i)}>
                <img src={src} alt="" width={96} height={96} loading="lazy" decoding="async" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Quantity({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const atMin = value <= 1;
  const atMax = value >= MAX_QTY;
  return (
    <div className="shop-qty" role="group" aria-label="Quantity">
      <button type="button" className="shop-qty-btn" aria-label="Decrease quantity" aria-disabled={atMin || undefined} onClick={() => !atMin && onChange(value - 1)}>&minus;</button>
      <output className="shop-qty-value" data-testid="qty" aria-live="polite">{value}</output>
      <button type="button" className="shop-qty-btn" aria-label="Increase quantity" aria-disabled={atMax || undefined} onClick={() => !atMax && onChange(value + 1)}>+</button>
    </div>
  );
}

function VariantPicker({ variants, value, onChange }: { variants: ShopVariant[]; value: string; onChange: (id: string) => void }) {
  const money = useShopMoney();
  return (
    <fieldset className="shop-variants">
      <legend>Choose an option</legend>
      <div role="radiogroup" aria-label="Choose an option" className="shop-variant-list">
        {variants.map((v) => (
          <label key={v.id} className={`shop-variant${v.id === value ? ' is-selected' : ''}`}>
            <input type="radio" name="variant" value={v.id} checked={v.id === value} onChange={() => onChange(v.id)} />
            <span className="shop-variant-name">{v.name}</span>
            <span className="shop-variant-meta">{money(v.priceMinor)}{!v.sellable ? ' \u00b7 In store only' : v.stock === 'out' ? ' \u00b7 Out of stock' : ''}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function pickDefault(p: ShopProduct): string {
  return (p.variants.find((v) => v.sellable && v.stock !== 'out') ?? p.variants[0])?.id ?? '';
}

function ProductDetail({ product, categoryName }: { product: ShopProduct; categoryName?: string }) {
  const money = useShopMoney();
  const [variantId, setVariantId] = useState(() => pickDefault(product));
  const [qty, setQty] = useState(1);
  useEffect(() => setVariantId(pickDefault(product)), [product]);
  const variant = useMemo(() => product.variants.find((v) => v.id === variantId) ?? product.variants[0], [product, variantId]);
  useShopPageTitle(product.name);
  if (!variant) return null;
  const estimate = addsTax(variant) ? estimateLine(variant.priceMinor, 1, variant.taxMode, variant.taxRateBps) : null;
  return (
    <article className="shop-product">
      <nav aria-label="Breadcrumb" className="shop-crumbs">
        <ol>
          <li><Link to="/">Home</Link></li>
          {product.categoryId && categoryName && <li><Link to={`/products?category=${product.categoryId}`}>{categoryName}</Link></li>}
          <li aria-current="page">{product.name}</li>
        </ol>
      </nav>
      <div className="shop-product-grid">
        <Gallery images={product.imageUrl ? [product.imageUrl] : []} alt={product.name} category={categoryName ?? null} />
        <div className="shop-product-info">
          <h1>{product.name}</h1>
          <p className="shop-price" data-testid="price">
            <strong>{money(variant.priceMinor)}</strong>
            {addsTax(variant) && <span className="shop-tax-note"> + tax</span>}
            {includesTax(variant) && <span className="shop-tax-note"> incl. tax</span>}
          </p>
          {estimate && <p className="shop-muted shop-estimate">Estimated {money(estimate.totalMinor)} with tax. Your final total is confirmed when you place the order.</p>}
          {variant.sellable && <StockBadge stock={variant.stock} />}
          {product.variants.length > 1 && <VariantPicker variants={product.variants} value={variant.id} onChange={(id) => { setVariantId(id); setQty(1); }} />}
          {variant.sellable && variant.stock !== 'out' && <Quantity value={qty} onChange={setQty} />}
          <AddToCart variant={variant} productName={product.name} productId={product.id} quantity={qty} />
          {product.description && <div className="shop-desc"><h2>About this item</h2><p className="shop-prose">{product.description}</p></div>}
        </div>
      </div>
    </article>
  );
}

function ProductNotFound() {
  useShopPageTitle('Product not found');
  return (
    <section className="shop-page shop-center">
      <h1>We could not find that product</h1>
      <p className="shop-muted">It may have been removed or is not available online.</p>
      <Link className="shop-btn" to="/products">Browse the shop</Link>
    </section>
  );
}

export function ProductPage() {
  const shopApi = useShopApi();
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['shop', 'product', id], queryFn: ({ signal }) => shopApi.product(id, signal) });
  const categories = useShopCategories();
  useShopPageTitle('Product');
  // Reserves a screen of height so the footer is not visible, then pushed down, when the product arrives (layout shift).
  if (query.isPending) return <div aria-busy="true" className="shop-product-pending"><p role="status" className="shop-loading"><span className="shop-spinner" aria-hidden="true" />Loading product&hellip;</p></div>;
  if (query.error) {
    if (query.error instanceof StorefrontApiError && query.error.status === 404) return <ProductNotFound />;
    return (
      <section className="shop-page shop-center" role="alert">
        <h1>We could not load this product</h1>
        <p className="shop-muted">{query.error.message}</p>
        <button type="button" className="shop-btn" onClick={() => void query.refetch()}>Try again</button>
      </section>
    );
  }
  const categoryName = categories.data?.find((c) => c.id === query.data.categoryId)?.name;
  return <ProductDetail product={query.data} categoryName={categoryName} />;
}

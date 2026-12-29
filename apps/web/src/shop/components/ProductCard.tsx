import { useState } from 'react';
import { Eye } from 'lucide-react';
import { Link } from 'react-router';
import type { ShopProduct, ShopStockState, ShopVariant } from '@storefront/contracts';
import { useCategoryName, useShopMoney } from '../shop-context';
import { AddToCart } from './AddToCart';
import { CategoryArt } from './CategoryArt';
import { QuickView } from './QuickView';
import { StockBadge } from './StockBadge';
import { addsTax } from './price';

const RANK: Record<ShopStockState, number> = { in_stock: 0, low: 1, out: 2 };

/** A shopper-facing stock summary across the variants that can actually be bought online. */
function bestStock(variants: ShopVariant[]): ShopStockState | null {
  const sellable = variants.filter((v) => v.sellable);
  if (!sellable.length) return null;
  return sellable.reduce((best, v) => (RANK[v.stock] < RANK[best] ? v.stock : best), sellable[0]!.stock);
}

/** The product's photo, or a captioned picture of its category, or plain blocks when it has neither. */
export function ProductImage({ src, alt, size, category = null, eager = false }: { src: string | null; alt: string; size: number; category?: string | null; eager?: boolean }) {
  if (!src && category) return <CategoryArt name={category} caption />;
  if (!src) {
    return (
      <div className="shop-card-ph" aria-hidden="true">
        <svg viewBox="0 0 64 64" width="44%" height="44%" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <rect x="8" y="30" width="22" height="22" rx="4" /><rect x="34" y="30" width="22" height="22" rx="4" /><rect x="21" y="8" width="22" height="22" rx="4" />
        </svg>
      </div>
    );
  }
  // Fixed intrinsic size + CSS aspect-ratio reserve the space, so lazy images never shift the layout.
  return <img className="shop-card-img" src={src} alt={alt} width={size} height={size} loading={eager ? 'eager' : 'lazy'} decoding="async" />;
}

export function ProductCard({ product }: { product: ShopProduct }) {
  const money = useShopMoney();
  const category = useCategoryName(product.categoryId);
  const href = `/p/${product.id}`;
  const cheapest = [...product.variants].sort((a, b) => a.priceMinor - b.priceMinor)[0];
  const stock = bestStock(product.variants);
  const single = product.variants.length === 1 ? product.variants[0]! : null;
  const [looking, setLooking] = useState(false);
  const anySellable = product.variants.some((v) => v.sellable);
  return (
    <article className="shop-card">
      <Link to={href} className="shop-card-link">
        <div className="shop-card-media"><ProductImage src={product.imageUrl} alt="" size={400} category={category} /></div>
        <h3 className="shop-card-name">{product.name}</h3>
      </Link>
      <button type="button" className="shop-quick-open" onClick={() => setLooking(true)}><Eye size={18} aria-hidden="true" /><span>Quick view<span className="sf-sr-only"> of {product.name}</span></span></button>
      {looking && <QuickView product={product} onClose={() => setLooking(false)} />}
      <p className="shop-card-price">
        {product.variants.length > 1 && <><span className="shop-from">from</span>{' '}</>}
        <strong>{money(product.fromPriceMinor)}</strong>
        {cheapest && addsTax(cheapest) && <span className="shop-tax-note"> + tax</span>}
      </p>
      <div className="shop-card-foot">
        {!anySellable ? <p className="shop-instore">Available in store</p> : (
          <>
            {stock && <StockBadge stock={stock} />}
            {single
              ? <AddToCart variant={single} productName={product.name} productId={product.id} nameSuffix={product.name} className="shop-btn-sm" />
              : <Link to={href} className="shop-btn shop-btn-ghost shop-btn-sm" aria-label={`Choose options for ${product.name}`}>Choose options</Link>}
          </>
        )}
      </div>
    </article>
  );
}

export function ProductGrid({ products }: { products: ShopProduct[] }) {
  return <ul className="shop-grid">{products.map((p) => <li key={p.id}><ProductCard product={p} /></li>)}</ul>;
}

export function ProductSkeletons({ count = 8 }: { count?: number }) {
  return (
    <ul className="shop-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <li key={i}><div className="shop-card shop-skel"><div className="shop-card-media" /><span className="shop-skel-line" /><span className="shop-skel-line short" /></div></li>
      ))}
    </ul>
  );
}

import { useState } from 'react';
import { Link } from 'react-router';
import type { ShopProduct } from '@storefront/contracts';
import { Dialog } from '@storefront/ui';
import { useCategoryName } from '../shop-context';
import { AddToCart } from './AddToCart';
import { ProductImage } from './ProductCard';
import { StockBadge } from './StockBadge';
import { VariantPicker, VariantPrice, pickDefault } from './VariantPicker';

/** Look closer, choose and add without losing your place in the list. */
export function QuickView({ product, onClose }: { product: ShopProduct; onClose: () => void }) {
  const category = useCategoryName(product.categoryId);
  const [variantId, setVariantId] = useState(() => pickDefault(product));
  const variant = product.variants.find((v) => v.id === variantId) ?? product.variants[0];
  if (!variant) return null;
  return (
    <Dialog open onClose={onClose} title={product.name} wide>
      <div className="shop-quick">
        <div className="shop-gallery-main"><ProductImage src={product.imageUrl} alt={product.name} size={800} category={category} eager /></div>
        <div className="shop-product-info">
          <VariantPrice variant={variant} />
          {variant.sellable && <StockBadge stock={variant.stock} />}
          {product.variants.length > 1 && <VariantPicker variants={product.variants} value={variant.id} onChange={setVariantId} />}
          <AddToCart key={variant.id} variant={variant} productName={product.name} productId={product.id} />
          {product.description && <p className="shop-prose shop-quick-text">{product.description}</p>}
          <Link to={`/p/${product.id}`} className="shop-link" onClick={onClose}>See full details</Link>
        </div>
      </div>
    </Dialog>
  );
}

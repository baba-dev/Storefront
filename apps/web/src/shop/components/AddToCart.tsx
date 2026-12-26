import { useId, useState } from 'react';
import type { ShopVariant } from '@storefront/contracts';
import { MAX_QTY, useCart } from '../cart';

type Props = { variant: ShopVariant; productName: string; quantity?: number; label?: string; nameSuffix?: string; className?: string };

/**
 * The one place that decides what a shopper can do with a variant:
 * not sold online -> "Available in store" (no button); out of stock -> aria-disabled button with a visible reason;
 * otherwise adds to the cart and announces it in a polite live region.
 */
export function AddToCart({ variant, productName, quantity = 1, label = 'Add to cart', nameSuffix, className = '' }: Props) {
  const add = useCart((s) => s.add);
  const inCart = useCart((s) => s.lines.find((l) => l.variantId === variant.id)?.quantity ?? 0);
  const [message, setMessage] = useState('');
  const hintId = useId();

  if (!variant.sellable) {
    return <p className="shop-instore">Available in store</p>;
  }
  const out = variant.stock === 'out';
  const click = () => {
    if (out) return;
    if (inCart >= MAX_QTY) { setMessage(`Your cart already has the most you can order of ${productName} (${MAX_QTY}).`); return; }
    add(variant.id, quantity);
    setMessage(`Added ${productName} to cart`);
  };
  return (
    <div className="shop-add">
      <button type="button" className={`shop-btn shop-add-btn ${className}`} aria-disabled={out || undefined} aria-describedby={out ? hintId : undefined}
        onClick={click}>{label}{nameSuffix && <span className="sf-sr-only"> {nameSuffix}</span>}</button>
      {out && <p id={hintId} className="shop-add-hint">Out of stock, so it can&rsquo;t be added right now.</p>}
      <p className="shop-added" role="status" aria-live="polite">{message}</p>
    </div>
  );
}

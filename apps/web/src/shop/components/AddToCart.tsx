import { useEffect, useId, useState } from 'react';
import { Check } from 'lucide-react';
import type { ShopVariant } from '@storefront/contracts';
import { MAX_QTY, useCart } from '../cart';

type Props = { variant: ShopVariant; productName: string; productId?: string; quantity?: number; label?: string; nameSuffix?: string; className?: string };

/**
 * The one place that decides what a shopper can do with a variant:
 * not sold online -> "Available in store" (no button); out of stock -> aria-disabled button with a visible reason;
 * otherwise adds to the cart and announces it in a polite live region.
 */
export function AddToCart({ variant, productName, productId, quantity = 1, label = 'Add to cart', nameSuffix, className = '' }: Props) {
  const add = useCart((s) => s.add);
  const inCart = useCart((s) => s.lines.find((l) => l.variantId === variant.id)?.quantity ?? 0);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  // Counts successful adds, so adding again restarts the tick.
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(0), 1500);
    return () => clearTimeout(timer);
  }, [added]);
  const hintId = useId();

  if (!variant.sellable) {
    return <p className="shop-instore">Available in store</p>;
  }
  const out = variant.stock === 'out';
  const click = () => {
    if (out) return;
    if (add(variant.id, quantity, productId)) { setFailed(false); setAdded((n) => n + 1); setMessage(`Added ${productName} to cart`); return; }
    setFailed(true);
    setMessage(inCart >= MAX_QTY
      ? `Your cart already has the most you can order of ${productName} (${MAX_QTY}).`
      : `Your cart is full. Remove an item to add ${productName}.`);
  };
  return (
    <div className="shop-add">
      <button type="button" className={`shop-btn shop-add-btn ${className}`} aria-disabled={out || undefined} aria-describedby={out ? hintId : undefined}
        onClick={click}>{label}{nameSuffix && <span className="sf-sr-only"> {nameSuffix}</span>}
        {/* Only for the eye: the message below is what screen readers hear. */}
        {added > 0 && <span className="shop-add-done" aria-hidden="true"><Check size={18} />Added</span>}</button>
      {out && <p id={hintId} className="shop-add-hint">Out of stock, so it can&rsquo;t be added right now.</p>}
      {/* Always mounted (empty it has no height), so the text change is announced rather than a new region appearing. */}
      <p className={`shop-added${failed ? ' is-error' : ''}`} role="status" aria-live="polite">{message}</p>
    </div>
  );
}

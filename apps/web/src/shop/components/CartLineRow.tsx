import { useId } from 'react';
import { Link } from 'react-router';
import { MAX_QTY, useCart } from '../cart';
import { estimateLine } from '../pricing';
import { useShopMoney } from '../shop-context';
import type { CartItem } from '../use-cart-items';
import { addsTax } from './price';
import { ProductImage } from './ProductCard';

/** What the shopper should know about a line before ordering. `problem` comes from the server's answer to an order attempt. */
function note(item: CartItem, problem?: string): { text: string; tone: 'bad' | 'warn' } | null {
  if (problem) return { text: problem, tone: 'bad' };
  if (item.state === 'unavailable') return { text: 'No longer available. Remove it to continue.', tone: 'bad' };
  if (item.state === 'in_store') return { text: 'Only sold in store. Remove it to continue.', tone: 'bad' };
  if (item.variant?.stock === 'out') return { text: 'Out of stock right now. The shop confirms stock when you place the order.', tone: 'warn' };
  if (item.variant?.stock === 'low') return { text: 'Only a few left. The shop confirms stock when you place the order.', tone: 'warn' };
  return null;
}

export function CartLineRow({ item, problem, compact = false }: { item: CartItem; problem?: string; compact?: boolean }) {
  const money = useShopMoney();
  const setQty = useCart((s) => s.setQty);
  const remove = useCart((s) => s.remove);
  const noteId = useId();
  const { line, product, variant } = item;
  const name = product?.name ?? 'Item';
  const multi = (product?.variants.length ?? 0) > 1;
  const label = multi && variant ? `${name}, ${variant.name}` : name;
  const message = note(item, problem);
  const estimate = variant ? estimateLine(variant.priceMinor, line.quantity, variant.taxMode, variant.taxRateBps) : null;
  const flagged = message?.tone === 'bad';
  const atMin = line.quantity <= 1, atMax = line.quantity >= MAX_QTY;
  return (
    <li className={`shop-line${flagged ? ' is-problem' : ''}${compact ? ' is-compact' : ''}`} data-variant-id={line.variantId} aria-describedby={message ? noteId : undefined}>
      <div className="shop-line-media"><ProductImage src={product?.imageUrl ?? null} alt="" size={160} /></div>
      <div className="shop-line-body">
        <div className="shop-line-title">
          {product ? <Link to={`/p/${product.id}`} className="shop-line-name">{name}</Link> : <span className="shop-line-name">Item no longer in the shop</span>}
          {multi && variant && <span className="shop-line-variant">{variant.name}</span>}
        </div>
        {variant && (
          <p className="shop-line-unit">{money(variant.priceMinor)} each{addsTax(variant) && <span className="shop-tax-note"> + tax</span>}</p>
        )}
        {message && <p id={noteId} className={`shop-line-note is-${message.tone}`} role={flagged && problem ? 'alert' : undefined}>{message.text}</p>}
        <div className="shop-line-actions">
          {item.state !== 'unavailable' && (
            <div className="shop-qty" role="group" aria-label={`Quantity of ${label}`}>
              <button type="button" className="shop-qty-btn" aria-label={`Decrease quantity of ${label}`} aria-disabled={atMin || undefined} onClick={() => !atMin && setQty(line.variantId, line.quantity - 1)}>&minus;</button>
              <output className="shop-qty-value" aria-live="polite">{line.quantity}</output>
              <button type="button" className="shop-qty-btn" aria-label={`Increase quantity of ${label}`} aria-disabled={atMax || undefined} onClick={() => !atMax && setQty(line.variantId, line.quantity + 1)}>+</button>
            </div>
          )}
          <button type="button" className="shop-link-btn shop-remove" onClick={() => remove(line.variantId)} aria-label={`Remove ${label} from cart`}>Remove</button>
          {estimate && <p className="shop-line-total" aria-label={`Estimated line total ${money(estimate.totalMinor)}`}><span className="shop-muted">Est.</span> <strong>{money(estimate.totalMinor)}</strong></p>}
        </div>
      </div>
    </li>
  );
}

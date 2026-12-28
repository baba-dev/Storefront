import type { ShopProduct, ShopVariant } from '@storefront/contracts';
import { useShopMoney } from '../shop-context';
import { addsTax, includesTax } from './price';

/** The option to start on: the first that can be bought. */
export function pickDefault(p: ShopProduct): string {
  return (p.variants.find((v) => v.sellable && v.stock !== 'out') ?? p.variants[0])?.id ?? '';
}

export function VariantPrice({ variant }: { variant: ShopVariant }) {
  const money = useShopMoney();
  return (
    <p className="shop-price" data-testid="price">
      <strong>{money(variant.priceMinor)}</strong>
      {addsTax(variant) && <span className="shop-tax-note"> + tax</span>}
      {includesTax(variant) && <span className="shop-tax-note"> incl. tax</span>}
    </p>
  );
}

export function VariantPicker({ variants, value, onChange }: { variants: ShopVariant[]; value: string; onChange: (id: string) => void }) {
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

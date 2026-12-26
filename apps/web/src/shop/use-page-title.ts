import { useContext, useEffect } from 'react';
import { ShopConfigContext } from './shop-context';

const DESCRIPTION = 'Browse products and place an order online. The shop confirms your payment by hand.';

/** Replaces the merchant app's meta description (from index.html) with one suited to the public shop. */
function setDescription(text: string) {
  let tag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!tag) { tag = document.createElement('meta'); tag.name = 'description'; document.head.appendChild(tag); }
  tag.content = text;
}

/** Sets the tab title to "<page> · <shop name>" (or "<page> · Online shop" before the name is known) and the description. */
export function useShopPageTitle(title: string) {
  const name = useContext(ShopConfigContext)?.name;
  useEffect(() => {
    document.title = `${title} · ${name || 'Online shop'}`;
    setDescription(name ? `${name}: ${DESCRIPTION}` : DESCRIPTION);
  }, [title, name]);
}

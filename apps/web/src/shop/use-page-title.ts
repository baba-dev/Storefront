import { useContext, useEffect } from 'react';
import { ShopConfigContext, useIsDemoShop } from './shop-context';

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
  const demo = useIsDemoShop();
  useEffect(() => {
    document.title = `${demo ? '[DEMO] ' : ''}${title} · ${name || 'Online shop'}`;
    setDescription(demo ? 'A demonstration shop with made-up products. Orders placed here are not real.' : name ? `${name}: ${DESCRIPTION}` : DESCRIPTION);
  }, [title, name, demo]);
}

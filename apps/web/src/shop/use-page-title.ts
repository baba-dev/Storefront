import { useEffect } from 'react';
import { useContext } from 'react';
import { ShopConfigContext } from './shop-context';

/** Sets the tab title to "<page> · <shop name>" for the lifetime of the page. */
export function useShopPageTitle(title: string) {
  const name = useContext(ShopConfigContext)?.name;
  useEffect(() => { document.title = name ? `${title} · ${name}` : title; }, [title, name]);
}

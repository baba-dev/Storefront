/**
 * The shop is intentionally online-only in v1: this entry does not register the service worker and there is no
 * offline catalogue. Prices and stock must be live, and a stale cached catalogue could mislead a shopper. A device that
 * already has the merchant worker (scope /) still controls /shop, so an offline visit boots and then shows the
 * "could not open the shop" state with a retry button.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@storefront/ui/styles.css';
import '@fontsource-variable/plus-jakarta-sans';
import './shop.css';
import { ShopApp } from './ShopApp';
import { applyTheme, usePrefs } from '../state/prefs';
import { selectShopMode } from './shop-mode';

// Shoppers get the same theme preference as the merchant app, with no session, register or admin code.
applyTheme(usePrefs.getState().theme);
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (usePrefs.getState().theme === 'system') applyTheme('system'); });

const node = document.getElementById('root');
if (!node) throw new Error('Missing application root');
const root = createRoot(node);
if (selectShopMode(window.location.pathname) === 'demo') {
  // Loaded only for /shop/demo/*: live shoppers never download the demo catalogue or adapter.
  void import('./demo-adapter').then(({ demoShop }) => root.render(<React.StrictMode><ShopApp demoShop={demoShop} /></React.StrictMode>));
} else {
  root.render(<React.StrictMode><ShopApp /></React.StrictMode>);
}

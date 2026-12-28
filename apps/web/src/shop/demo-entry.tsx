import React from 'react';
import type { Root } from 'react-dom/client';
import { ShopApp } from './ShopApp';
import { parseDemoPath } from './shop-mode';

/**
 * Starts the demo shop for a /shop/demo/* URL. Loaded only for those URLs (the entry imports it dynamically), so live shoppers never
 * download a demo catalogue, the demo adapter, the order store or the not-found page.
 */
export function mountDemo(root: Root, pathname: string): void {
  const parsed = parseDemoPath(pathname);
  const notFound = (title?: string, body?: string) => void import('./DemoNotFound').then(({ DemoNotFound }) =>
    root.render(<React.StrictMode><DemoNotFound {...(title ? { title } : {})} {...(body ? { body } : {})} /></React.StrictMode>));
  if (parsed.slug) {
    const slug = parsed.slug;
    void Promise.all([import('./demo-catalogues'), import('./demo-adapter')])
      .then(async ([{ loadDemoCatalogue }, { createDemoShop }]) => {
        const catalogue = await loadDemoCatalogue(slug);
        root.render(<React.StrictMode><ShopApp demo={{ slug, outletName: catalogue.name, api: createDemoShop(slug, catalogue).api }} /></React.StrictMode>);
      })
      .catch(() => notFound('We could not open the demo shop', 'Check your connection and reload this page.'));
  } else if (parsed.bare) {
    window.location.replace('/shop/demo/toys');
  } else {
    notFound();
  }
}

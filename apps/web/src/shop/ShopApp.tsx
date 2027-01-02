import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';
import { StorefrontApiError } from '../lib/api';
import { shopApi } from './shop-api';
import { ShopBackendContext, ShopConfigContext, useShopApi, type ShopBackend } from './shop-context';
import { reloadCart } from './cart';
import { selectShopMode, setShopMode, shopBasename } from './shop-mode';
import type { DemoShopSlug } from '../lib/demo-shop-slugs';
import type { ShopApi } from './shop-api';
import { ShopLayout, ShopMessage } from './ShopLayout';
import { shopRoutes } from './routes';

const makeQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000, refetchOnWindowFocus: false,
      retry: (count, error) => !(error instanceof StorefrontApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

function ShopGate() {
  const api = useShopApi();
  const query = useQuery({ queryKey: ['shop', 'config'], queryFn: ({ signal }) => api.config(signal) });
  if (query.isPending) return <ShopMessage kind="loading" title="Opening the shop" />;
  if (query.error) {
    const closed = query.error instanceof StorefrontApiError && query.error.code === 'SHOP_DISABLED';
    return closed
      ? <ShopMessage kind="closed" title="The shop is not open right now" body="Please check back soon." />
      : <ShopMessage kind="error" title="We could not open the shop" body="Check your connection and try again." onRetry={() => void query.refetch()} />;
  }
  return (
    <ShopConfigContext.Provider value={query.data}>
      <Routes>
        <Route element={<ShopLayout />}>
          {shopRoutes.map((r) => <Route key={r.path} path={r.path} element={r.element} />)}
        </Route>
      </Routes>
    </ShopConfigContext.Provider>
  );
}

/**
 * The public shop: own router, own query client, no merchant session.
 * `demo` is honoured ONLY when the page is under /shop/demo (the entry passes it only then). A live /shop path always uses the
 * real client with the /shop basename, whatever is passed, so the demo adapter can never be reached by accident.
 */
export function ShopApp({ demo }: { demo?: { slug: DemoShopSlug; outletName: string; api: ShopApi } } = {}) {
  const [queryClient] = useState(makeQueryClient);
  const [{ mode, backend, basename }] = useState(() => {
    const isDemo = !!demo && selectShopMode(window.location.pathname) === 'demo';
    const mode = isDemo ? 'demo' as const : 'live' as const;
    // Demo and live share an origin: switch the storage keys before anything reads the cart or an earlier attempt.
    if (setShopMode(mode)) reloadCart();
    const backend: ShopBackend = isDemo && demo ? { api: demo.api, demo: { slug: demo.slug, outletName: demo.outletName } } : { api: shopApi, demo: null };
    return { mode, backend, basename: shopBasename(mode, isDemo ? demo?.slug : undefined) };
  });
  // Scopes shop-only document styles (scroll padding for the sticky header and fixed action bar) to this entry.
  useEffect(() => {
    document.documentElement.classList.add('shop-doc');
    document.documentElement.classList.toggle('shop-demo-doc', mode === 'demo');
    return () => document.documentElement.classList.remove('shop-doc', 'shop-demo-doc');
  }, [mode]);
  return (
    <ShopBackendContext.Provider value={backend}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter basename={basename}>
          <ShopGate />
        </BrowserRouter>
      </QueryClientProvider>
    </ShopBackendContext.Provider>
  );
}

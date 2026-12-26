import { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router';
import { StorefrontApiError } from '../lib/api';
import { shopApi } from './shop-api';
import { ShopConfigContext } from './shop-context';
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
  const query = useQuery({ queryKey: ['shop', 'config'], queryFn: ({ signal }) => shopApi.config(signal) });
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

/** The public shop: own router (basename /shop), own query client, no merchant session. */
export function ShopApp() {
  const [queryClient] = useState(makeQueryClient);
  // Scopes shop-only document styles (scroll padding for the sticky header and fixed action bar) to this entry.
  useEffect(() => {
    document.documentElement.classList.add('shop-doc');
    return () => document.documentElement.classList.remove('shop-doc');
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename="/shop">
        <ShopGate />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

import type { ReactElement } from 'react';
import { HomePagePlaceholder } from './pages/HomePage';
import { ProductsPagePlaceholder } from './pages/ProductsPage';
import { ProductPagePlaceholder } from './pages/ProductPage';
import { CartPagePlaceholder } from './pages/CartPage';
import { CheckoutPagePlaceholder } from './pages/CheckoutPage';
import { OrderPagePlaceholder } from './pages/OrderPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Route table, relative to the router basename `/shop`. Tasks 10 and 11 swap the placeholders for the real pages. */
export const shopRoutes: { path: string; element: ReactElement }[] = [
  { path: '/', element: <HomePagePlaceholder /> },
  { path: '/products', element: <ProductsPagePlaceholder /> },
  { path: '/p/:id', element: <ProductPagePlaceholder /> },
  { path: '/cart', element: <CartPagePlaceholder /> },
  { path: '/checkout', element: <CheckoutPagePlaceholder /> },
  { path: '/order/:code', element: <OrderPagePlaceholder /> },
  { path: '*', element: <NotFoundPage /> },
];

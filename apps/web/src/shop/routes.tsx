import type { ReactElement } from 'react';
import { HomePage } from './pages/HomePage';
import { ProductsPage } from './pages/ProductsPage';
import { ProductPage } from './pages/ProductPage';
import { CartPagePlaceholder } from './pages/CartPage';
import { CheckoutPagePlaceholder } from './pages/CheckoutPage';
import { OrderPagePlaceholder } from './pages/OrderPage';
import { NotFoundPage } from './pages/NotFoundPage';

/** Route table, relative to the router basename `/shop`. Task 11 swaps the remaining placeholders (cart, checkout, order) for the real pages. */
export const shopRoutes: { path: string; element: ReactElement }[] = [
  { path: '/', element: <HomePage /> },
  { path: '/products', element: <ProductsPage /> },
  { path: '/p/:id', element: <ProductPage /> },
  { path: '/cart', element: <CartPagePlaceholder /> },
  { path: '/checkout', element: <CheckoutPagePlaceholder /> },
  { path: '/order/:code', element: <OrderPagePlaceholder /> },
  { path: '*', element: <NotFoundPage /> },
];

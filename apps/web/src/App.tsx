import { useOnboardingGate } from './features/onboarding/useOnboardingGate';
import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { EmptyState, LoadingBlock } from '@storefront/ui';
import { ShieldAlert } from 'lucide-react';
import { useSession } from './state/session';
import { canAccess, type RouteKey } from './state/permissions';
import { DemoPicker, DemoShopRoute } from './features/auth/DemoPicker';
import { Recover, ResetPassword, ServiceUnavailable, SignIn, SignUp, Splash, VerifyEmail } from './features/auth/Auth';
import { AppShell } from './features/shell/AppShell';
import { Overview } from './features/merchant/Overview';
import { Setup } from './features/onboarding/Setup';
import { useConnectivityListeners } from './state/connectivity';

const Register = lazy(() => import('./features/register/Register').then((m) => ({ default: m.Register })));
const Orders = lazy(() => import('./features/merchant/Orders').then((m) => ({ default: m.Orders })));
const OrderDetail = lazy(() => import('./features/merchant/Orders').then((m) => ({ default: m.OrderDetail })));
const OnlineOrders = lazy(() => import('./features/shop/OnlineOrders').then((m) => ({ default: m.OnlineOrders })));
const OnlineOrderDetail = lazy(() => import('./features/shop/OnlineOrderDetail').then((m) => ({ default: m.OnlineOrderDetail })));
const Products = lazy(() => import('./features/merchant/Products').then((m) => ({ default: m.Products })));
const Barcodes = lazy(() => import('./features/barcodes/Barcodes').then((m) => ({ default: m.Barcodes })));
const Labels = lazy(() => import('./features/labels/Labels').then((m) => ({ default: m.Labels })));
const Inventory = lazy(() => import('./features/merchant/Inventory').then((m) => ({ default: m.Inventory })));
const Purchasing = lazy(() => import('./features/merchant/Purchasing').then((m) => ({ default: m.Purchasing })));
const Customers = lazy(() => import('./features/merchant/Customers').then((m) => ({ default: m.Customers })));
const Reports = lazy(() => import('./features/merchant/Reports').then((m) => ({ default: m.Reports })));
const Integrations = lazy(() => import('./features/merchant/Integrations').then((m) => ({ default: m.Integrations })));
const Settings = lazy(() => import('./features/merchant/Settings').then((m) => ({ default: m.Settings })));
const Gallery = lazy(() => import('./features/gallery/Gallery').then((m) => ({ default: m.Gallery })));

function Protected({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const loc = useLocation();
  if (status === 'loading') return <Splash />;
  if (status === 'unavailable') return <ServiceUnavailable />;
  if (status === 'anonymous') return <Navigate to="/signin" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

/** 403-style screen when the signed-in role cannot see a route. The server still enforces every request. */
function Gate({ route, children }: { route: RouteKey; children: ReactNode }) {
  const { me } = useSession();
  if (!canAccess(me?.role ?? null, route)) {
    return <div className="page"><EmptyState icon={ShieldAlert} title="You don't have access to this area">Your role ({me?.role ?? 'unknown'}) can't open this page. Ask a manager or the account owner if you need access.</EmptyState></div>;
  }
  return <>{children}</>;
}
const page = (route: RouteKey, el: ReactNode) => <Gate route={route}><Suspense fallback={<div className="page"><LoadingBlock rows={6} /></div>}>{el}</Suspense></Gate>;

/** Sends owners of brand-new businesses (no products, orders or finished setup) to guided onboarding. */
function HomeRedirect() {
  const { me } = useSession();
  const gate = useOnboardingGate();
  if (gate === 'loading') return <Splash />;
  if (gate === 'needed') return <Navigate to="/setup" replace />;
  if (me && !canAccess(me.role, 'overview')) return <Navigate to={canAccess(me.role, 'pos') ? '/pos' : canAccess(me.role, 'inventory') ? '/inventory' : '/products'} replace />;
  return page('overview', <Overview />);
}

export function App() {
  useConnectivityListeners();
  const { status } = useSession();
  return (
    <Routes>
      <Route path="/signin" element={status === 'loading' ? <Splash /> : status === 'unavailable' ? <ServiceUnavailable /> : <SignIn />} />
      <Route path="/signup" element={<SignUp />} />
      <Route path="/recover" element={<Recover />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/demo" element={<DemoPicker />} />
      <Route path="/demo/:slug" element={<DemoShopRoute />} />
      <Route path="/setup" element={<Protected><Setup /></Protected>} />
      <Route path="/gallery" element={<Suspense fallback={<Splash />}><Gallery /></Suspense>} />
      <Route element={<Protected><AppShell /></Protected>}>
        <Route index element={<HomeRedirect />} />
        <Route path="pos" element={page('pos', <Register />)} />
        <Route path="orders" element={page('orders', <Orders />)} />
        <Route path="orders/:id" element={page('orders', <OrderDetail />)} />
        <Route path="online-orders" element={page('online-orders', <OnlineOrders />)} />
        <Route path="online-orders/:id" element={page('online-orders', <OnlineOrderDetail />)} />
        <Route path="products" element={page('products', <Products />)} />
        <Route path="barcodes" element={page('barcodes', <Barcodes />)} />
        <Route path="labels" element={page('labels', <Labels />)} />
        <Route path="inventory" element={page('inventory', <Inventory />)} />
        <Route path="purchasing" element={page('purchasing', <Purchasing />)} />
        <Route path="customers" element={page('customers', <Customers />)} />
        <Route path="reports" element={page('reports', <Reports />)} />
        <Route path="integrations" element={page('integrations', <Integrations />)} />
        <Route path="settings" element={page('settings', <Settings />)} />
        <Route path="*" element={<div className="page"><EmptyState title="Page not found">That page doesn't exist.</EmptyState></div>} />
      </Route>
    </Routes>
  );
}

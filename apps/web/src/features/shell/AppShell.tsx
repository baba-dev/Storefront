import { DemoGuide } from './DemoGuide';
import { LinkHost } from '../barcodes/LinkHost';
import { ScanButton } from '../../components/scan/ScanButton';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { ScanDefaults } from '../barcodes/ScanDefaults';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import {
  Barcode, BarChart3, Boxes, Check, ChevronDown, Command, LayoutDashboard, LogOut, Menu, Monitor, Moon, Package, PlugZap, ScanBarcode, Search, Tags,
  Globe, Settings2, ShoppingBag, Store, Sun, Truck, Users, Wifi, WifiOff, X,
} from 'lucide-react';
import { Banner, Button, ConfirmDialog, Dialog, Dropdown, IconButton, SearchInput, useAnnounce, useToast, type MenuEntry } from '@storefront/ui';
import { useSession } from '../../state/session';
import { liveApi } from '../../api';
import { describeError } from '../../lib/errors';
import { canAccess, type RouteKey } from '../../state/permissions';
import { useConnectivity } from '../../state/connectivity';
import { usePrefs, type ThemePref } from '../../state/prefs';
import { listPendingSales, listPendingReturns, useLiveQuery } from '../../lib/offline-db';
import { applyUpdate, onUpdateAvailable } from '../../pwa/register';
import { Brand } from '../auth/Auth';
import { useGlobalSync } from '../register/useSync';
import { useNewOnlineOrders } from '../shop/useNewOnlineOrders';
import { shopAdminAvailable } from '../shop/ShopAdminGate';
import { useDemoShopOutlet } from '../shop/useDemoOutlet';
import { useDemoShopOrderSync } from '../shop/useDemoShopOrderSync';

type Item = { key: RouteKey; to: string; label: string; icon: typeof Boxes; end?: boolean };
const GROUPS: { title: string; items: Item[] }[] = [
  { title: 'Workspace', items: [
    { key: 'overview', to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { key: 'pos', to: '/pos', label: 'Point of sale', icon: ScanBarcode },
    { key: 'orders', to: '/orders', label: 'Sales & orders', icon: ShoppingBag },
    { key: 'online-orders', to: '/online-orders', label: 'Online orders', icon: Globe },
  ] },
  { title: 'Manage', items: [
    { key: 'products', to: '/products', label: 'Products', icon: Package },
    { key: 'barcodes', to: '/barcodes', label: 'Barcodes', icon: Barcode },
    { key: 'labels', to: '/labels', label: 'Labels', icon: Tags },
    { key: 'inventory', to: '/inventory', label: 'Inventory', icon: Boxes },
    { key: 'purchasing', to: '/purchasing', label: 'Purchasing', icon: Truck },
    { key: 'customers', to: '/customers', label: 'Customers', icon: Users },
    { key: 'reports', to: '/reports', label: 'Reports', icon: BarChart3 },
  ] },
  { title: 'Settings', items: [
    { key: 'integrations', to: '/integrations', label: 'WooCommerce', icon: PlugZap },
    { key: 'settings', to: '/settings', label: 'Settings', icon: Settings2 },
  ] },
];

export function DemoBanner() {
  const { mode, signOut } = useSession();
  const navigate = useNavigate();
  if (mode !== 'demo') return null;
  return (
    <div className="demo-banner sf-no-print" role="region" aria-label="Demo mode notice">
      <span>DEMO MODE — sample data only<span className="demo-explainer">. No real sales, payments or customers.</span></span>
      <DemoGuide />
      <Button size="sm" variant="secondary" onClick={async () => { await signOut({ discardUnsynced: true }); navigate('/signin'); }}>Exit demo</Button>
    </div>
  );
}

function VerifyBanner({ email }: { email: string }) {
  const toast = useToast();
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => { if (cooldown <= 0) return; const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000); return () => window.clearTimeout(t); }, [cooldown]);
  return (
    <Banner tone="info" title="Verify your email." actions={
      <Button size="sm" variant="secondary" disabled={cooldown > 0} onClick={async () => {
        try { await liveApi.resendVerification(email); toast.show('Verification email sent (if your account still needs it).'); setCooldown(60); }
        catch (e) { toast.show(describeError(e).message, 'danger'); }
      }}>{cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend email'}</Button>}>
      We sent a verification link to {email}. You can keep working in the meantime.
    </Banner>
  );
}

export function ConnectivityIndicator() {
  const { browserOnline, serviceReachable } = useConnectivity();
  const { accountId } = useSession();
  const pending = useLiveQuery(() => listPendingSales(accountId).then((r) => r.length), [accountId], 0);
  const online = browserOnline && serviceReachable;
  return (
    <Link to="/pos" aria-label={`${online ? 'Online' : 'Offline'}${pending ? ` · ${pending} unsynced` : ''}`} className={`conn ${online ? '' : 'off'}`} title={online ? 'Connected to Storefront' : 'Not connected — unsynced sales are kept on this device'} style={{ textDecoration: 'none', color: 'inherit' }}>
      <span className="conn-dot" aria-hidden />
      {online ? <Wifi size={15} aria-hidden /> : <WifiOff size={15} aria-hidden />}
      <span className="conn-text">{online ? 'Online' : 'Offline'}{pending ? ` · ${pending} unsynced` : ''}</span>
    </Link>
  );
}

function CommandPalette({ open, onClose, items }: { open: boolean; onClose: () => void; items: Item[] }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const results = useMemo(() => items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase())), [items, q]);
  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { if (!open) setQ(''); }, [open]);
  const go = (to: string) => { onClose(); navigate(to); };
  return (
    <Dialog open={open} onClose={onClose} title="Go to…" description="Jump to any screen you have access to.">
      <div className="stack" style={{ gap: 8 }}>
        <SearchInput icon={<Search size={18} aria-hidden />} aria-label="Search screens" placeholder="Type a screen name" value={q} onChange={(e) => setQ(e.target.value)} data-autofocus
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, results.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
            if (e.key === 'Enter' && results[idx]) { e.preventDefault(); go(results[idx]!.to); }
          }} />
        <ul className="list" role="listbox" aria-label="Screens">
          {results.map((r, i) => (
            <li key={r.to} style={{ padding: 0 }}>
              <button type="button" role="option" aria-selected={i === idx} className="sf-menu-item" style={{ minHeight: 48, background: i === idx ? 'var(--green-soft)' : undefined }} onClick={() => go(r.to)}>
                <r.icon size={18} aria-hidden />{r.label}
              </button>
            </li>
          ))}
          {results.length === 0 ? <li className="muted">No matching screens</li> : null}
        </ul>
      </div>
    </Dialog>
  );
}

function UpdatePrompt() {
  const [reg, setReg] = useState<ServiceWorkerRegistration | null>(null);
  useEffect(() => { onUpdateAvailable(setReg); return () => onUpdateAvailable(null); }, []);
  if (!reg) return null;
  return (
    <div className="update-bar sf-no-print"><Banner tone="info" title="A new version is ready." actions={<><Button size="sm" onClick={() => applyUpdate(reg)}>Reload to update</Button><Button size="sm" variant="ghost" onClick={() => setReg(null)}>Later</Button></>}>Your current sale is saved and will be restored.</Banner></div>
  );
}

const themeOptions: { id: ThemePref; label: string; icon: typeof Sun }[] = [{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }, { id: 'system', label: 'System', icon: Monitor }];

export function AppShell() {
  const { me, workspace, setStore, mode, signOut, offlineSession, accountId, organizationId } = useSession();
  const pendingReturns=useLiveQuery(()=>mode==='live'?listPendingReturns(accountId,organizationId):Promise.resolve([]),[accountId,organizationId,mode],[]).filter(r=>r.accountId===accountId&&r.organizationId===organizationId&&mode==='live');
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const announce = useAnnounce();
  const { theme, setTheme } = usePrefs();
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setSystemDark(query.matches);
    query.addEventListener('change', sync); sync();
    return () => query.removeEventListener('change', sync);
  }, []);
  const effectiveDark = theme === 'system' ? systemDark : theme === 'dark';
  const [navOpen, setNavOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeNav = () => {
    setNavOpen(false);
    requestAnimationFrame(() => menuToggle.current?.focus());
  };
  useEffect(() => {
    if (!navOpen) return;
    closeButton.current?.focus();
    const wide = window.matchMedia('(min-width: 801px)');
    const dismiss = () => setNavOpen(false);
    wide.addEventListener('change', dismiss);
    return () => wide.removeEventListener('change', dismiss);
  }, [navOpen]);
  // Register rail: expand only on deliberate pointer movement, never for a cursor merely parked over it.
  const [railHot, setRailHot] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [signOutBlocked, setSignOutBlocked] = useState(0);
  const mainRef = useRef<HTMLElement>(null);
  useGlobalSync();

  // Online orders is offered in live mode and in the demo outlets that have a shop; the classic demo has none (a direct visit still explains why).
  const demoShop = useDemoShopOutlet();
  useDemoShopOrderSync();
  const allowed = useMemo(() => GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canAccess(me?.role ?? null, i.key) && !(i.key === 'online-orders' && !shopAdminAvailable(mode, demoShop))) })).filter((g) => g.items.length), [me?.role, mode, demoShop]);
  const newOnline = useNewOnlineOrders();
  const flat = useMemo(() => allowed.flatMap((g) => g.items), [allowed]);

  useEffect(() => { document.documentElement.dataset.mode = mode; document.title = `${mode === 'demo' ? '[DEMO] ' : ''}Storefront`; }, [mode]);
  useEffect(() => { setNavOpen(false); }, [location.pathname]);
  // Announce route changes for screen readers and move focus to the main region.
  const firstPath = useRef(location.pathname);
  useEffect(() => { if (firstPath.current === location.pathname) return; firstPath.current = location.pathname; mainRef.current?.focus({ preventScroll: true }); const label = flat.find((i) => (i.end ? location.pathname === i.to : location.pathname.startsWith(i.to)))?.label; if (label) announce(`${label} page`); }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((v) => !v); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);

  const store = me?.stores.find((s) => s.id === workspace.storeId);
  const storeEntries: MenuEntry[] = [{ type: 'label', id: 'l', label: 'Switch store' }, ...(me?.stores ?? []).map((s): MenuEntry => ({ id: s.id, label: s.name, checked: s.id === workspace.storeId, icon: s.id === workspace.storeId ? <Check size={16} aria-hidden /> : <span style={{ width: 16 }} />, onSelect: () => { setStore(s.id); toast.show(`Switched to ${s.name}`); } }))];
  const initials = (me?.user.name ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();

  const doSignOut = async (discard = false) => {
    const res = await signOut({ discardUnsynced: discard });
    if (res.blocked) { setSignOutBlocked(res.blocked); return; }
    navigate('/signin', { replace: true });
  };

  const userEntries: MenuEntry[] = [
    { type: 'label', id: 'who', label: `${me?.user.name ?? ''} · ${me?.role ?? ''}` },
    { type: 'label', id: 'theme', label: 'Appearance' },
    ...themeOptions.map((t): MenuEntry => ({ id: `t-${t.id}`, label: t.label, checked: theme === t.id, icon: <t.icon size={16} aria-hidden />, onSelect: () => setTheme(t.id) })),
    { type: 'separator', id: 's' },
    { id: 'out', label: 'Sign out', icon: <LogOut size={16} aria-hidden />, onSelect: () => void doSignOut() },
  ];

  return (
    <ScanProvider>
      <a href="#main" className="sf-skip-link">Skip to content</a>
      <DemoBanner />
      <div className="app">
        {navOpen ? <button className="scrim" aria-label="Close menu" tabIndex={-1} onClick={closeNav} /> : null}
        <aside id="primary-sidebar" onKeyDown={e => { if (navOpen && e.key === 'Escape') closeNav(); }} className="sidebar sf-no-print" data-open={navOpen} data-hot={railHot} aria-label="Primary" onPointerMove={(e) => { if (!railHot && (e.movementX || e.movementY)) setRailHot(true); }} onPointerLeave={() => setRailHot(false)}>
          <IconButton ref={closeButton} className="nav-close" label="Close navigation" onClick={closeNav}><X size={20} /></IconButton>
          <Link to="/" onClick={() => setNavOpen(false)} className="brand" aria-label="Storefront home"><span className="brand-mark"><Store size={20} aria-hidden /></span><strong>Storefront</strong></Link>
          <nav className="nav" aria-label="Main navigation">
            {allowed.map((g) => (
              <div key={g.title} role="group" aria-label={g.title}>
                <div className="nav-title" aria-hidden>{g.title}</div>
                {g.items.map((i) => (
                  i.key === 'online-orders' && newOnline.count > 0
                    // The count is drawn by CSS from data-count so the link's visible text stays "Online orders", which its accessible name contains.
                    ? <NavLink key={i.to} to={i.to} end={i.end} className="nav-link" onClick={() => setNavOpen(false)} title={i.label} aria-label={`${i.label}, ${newOnline.more ? `${newOnline.count}+` : newOnline.count} new`}><i.icon size={20} aria-hidden /><span className="nav-label">{i.label}</span><span className="nav-badge" aria-hidden data-count={newOnline.more ? `${newOnline.count}+` : String(newOnline.count)} /></NavLink>
                    : <NavLink key={i.to} to={i.to} end={i.end} className="nav-link" onClick={() => setNavOpen(false)} title={i.label}><i.icon size={20} aria-hidden /><span className="nav-label">{i.label}</span></NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-foot"><button type="button" className="nav-link" aria-label="Quick search Ctrl K" title="Quick search (Ctrl K)" style={{ width: '100%', border: 0, background: 'transparent' }} onClick={() => { setNavOpen(false); setPaletteOpen(true); }} ><Command size={20} aria-hidden /><span className="nav-label">Quick search <kbd className="k">Ctrl K</kbd></span></button></div>
        </aside>
        <div className="app-main" inert={navOpen}>
          <header className="topbar sf-no-print">
            <div className="topbar-left">
              <IconButton ref={menuToggle} aria-controls="primary-sidebar" aria-expanded={navOpen} label="Open navigation" className="menu-toggle" onClick={() => setNavOpen(true)}><Menu size={22} /></IconButton>
              <Dropdown align="left" triggerClassName="sf-btn sf-btn-ghost store-btn" triggerLabel={`Store: ${store?.name ?? 'none'}. Change store`} trigger={<><Store size={18} aria-hidden /><span>{store?.name ?? 'No store'}</span><ChevronDown size={16} aria-hidden /></>} entries={storeEntries} />
            </div>
            <div className="topbar-right">
              <span id="topbar-actions" className="topbar-actions" />
              <ScanButton />
              <ConnectivityIndicator />
              <IconButton label={effectiveDark ? 'Switch to light mode' : 'Switch to dark mode'} className="theme-quick-toggle" onClick={() => setTheme(effectiveDark ? 'light' : 'dark')}>{effectiveDark ? <Sun size={20} /> : <Moon size={20} />}</IconButton>
              <IconButton label="Search screens (Ctrl+K)" onClick={() => setPaletteOpen(true)} className="hide-sm"><Search size={20} /></IconButton>
              <Dropdown triggerClassName="sf-icon-btn" trigger={<><span className="avatar" aria-hidden="true">{initials || '?'}</span><span className="sf-sr-only">Account menu</span></>} entries={userEntries} />
            </div>
          </header>
          {offlineSession ? <div style={{ padding: '12px 24px 0' }}><Banner tone="warn" title="Offline — using your last signed-in session.">Your sign-in will be verified when the connection returns. Checkout requires reconnection unless this merchant's offline-cash pilot is explicitly enabled. Any saved payment attempts stay unconfirmed until the server verifies them.</Banner></div> : null}
          {me && !me.user.emailVerified && mode === 'live' ? <div style={{ padding: '12px 24px 0' }}><VerifyBanner email={me.user.email} /></div> : null}
          <main id="main" ref={mainRef} tabIndex={-1} style={{ outline: 'none' }}>
            {pendingReturns.length>0?<div className="page" role="status"><Link className="link" to="/orders">{pendingReturns.length} saved refund request(s) require recovery — do not pay out again.</Link></div>:null}
            <Outlet />
          </main>
        </div>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} items={flat} />
      <UpdatePrompt />
      <ConfirmDialog open={signOutBlocked > 0} tone="danger" title="Recover payments before signing out"
        message={`${signOutBlocked} payment or refund request(s) require recovery before logout. Open the register recovery queue for sales or Sales & orders for refunds.`}
        confirmLabel="Return to point of sale" onCancel={() => setSignOutBlocked(0)} onConfirm={() => { setSignOutBlocked(0); navigate('/pos'); }} />
      <LinkHost />
      <ScanDefaults />
    </ScanProvider>
  );
}

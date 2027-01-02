import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router';
import { cartCount, useCart } from './cart';
import { useIsDemoShop, useShopConfig } from './shop-context';
import { DemoBanner } from './components/DemoBanner';
import { useShopPageTitle } from './use-page-title';
import { resolveTheme, usePrefs } from '../state/prefs';

const icon = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;

function ThemeToggle() {
  const theme = usePrefs((s) => s.theme);
  const setTheme = usePrefs((s) => s.setTheme);
  const dark = resolveTheme(theme) === 'dark';
  return (
    <button type="button" className="shop-icon-btn" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
      {dark
        ? <svg {...icon}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
        : <svg {...icon}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>}
    </button>
  );
}

function SearchBox() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const urlQuery = location.pathname === '/products' ? params.get('q') ?? '' : '';
  const [value, setValue] = useState(urlQuery);
  useEffect(() => setValue(urlQuery), [urlQuery]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products');
  };
  return (
    <form className="shop-search" role="search" onSubmit={submit}>
      <label className="sf-sr-only" htmlFor="shop-search-input">Search products</label>
      <input id="shop-search-input" className="shop-input" type="search" name="q" value={value} maxLength={80} placeholder="Search products" autoComplete="off" enterKeyHint="search" onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="shop-icon-btn shop-search-go" aria-label="Search">
        <svg {...icon}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      </button>
    </form>
  );
}

function CartLink() {
  const count = useCart((s) => cartCount(s.lines));
  const [atStart] = useState(count);
  const announce = `${count} ${count === 1 ? 'item' : 'items'} in cart`;
  return (
    <>
      <NavLink to="/cart" className="shop-icon-btn shop-cart-link" aria-label={`Cart, ${announce}`}>
        <svg {...icon}><path d="M6 6h15l-1.6 9H7.6L6 3H3" /><circle cx="9" cy="20" r="1.2" /><circle cx="18" cy="20" r="1.2" /></svg>
        {count > 0 && <span key={count} className={`shop-badge${count === atStart ? '' : ' is-new'}`} aria-hidden="true">{count > 99 ? '99+' : count}</span>}
      </NavLink>
      {/* Polite live region so a screen reader hears the count change after Add to cart. */}
      <span className="sf-sr-only" role="status" aria-live="polite">{announce}</span>
    </>
  );
}

/** Moves focus to <main> after in-app navigation so keyboard and screen reader users land on the new page. */
function useRouteFocus(ref: React.RefObject<HTMLElement | null>) {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    window.scrollTo?.(0, 0);
    ref.current?.focus({ preventScroll: true });
  }, [pathname, ref]);
}

export function ShopLayout() {
  const config = useShopConfig();
  const demo = useIsDemoShop();
  const main = useRef<HTMLElement>(null);
  useRouteFocus(main);
  return (
    <div className="shop-root">
      <a className="sf-skip-link" href="#shop-main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>Skip to content</a>
      <header className="shop-header">
        {demo && <DemoBanner />}
        <div className="shop-bar">
          <Link to="/" className="shop-brand"><span className="shop-brand-mark" aria-hidden="true">{config.name.trim().charAt(0).toUpperCase() || 'S'}</span><span className="shop-brand-name">{config.name}</span></Link>
          <SearchBox />
          <div className="shop-actions"><ThemeToggle /><CartLink /></div>
        </div>
      </header>
      <main id="shop-main" ref={main} tabIndex={-1} className="shop-main"><Outlet /></main>
      <footer className="shop-footer">
        <div className="shop-footer-inner">
          {config.contactText && <section aria-labelledby="shop-contact-h"><h2 id="shop-contact-h">Contact</h2><p className="shop-prose">{config.contactText}</p></section>}
          {config.policyText && <section aria-labelledby="shop-policy-h"><h2 id="shop-policy-h">Shop policies</h2><p className="shop-prose">{config.policyText}</p></section>}
          <p className="shop-muted shop-copy">{config.name}</p>
        </div>
      </footer>
    </div>
  );
}

type MessageProps = { kind: 'loading' | 'closed' | 'error'; title: string; body?: string; onRetry?: () => void };

/** Full-page state shown before the shop configuration is available (loading, closed, or unreachable). */
export function ShopMessage({ kind, title, body, onRetry }: MessageProps) {
  useShopPageTitle(title);
  const demo = useIsDemoShop();
  return (
    <div className="shop-root">
      {demo && <DemoBanner />}
      <main className="shop-main shop-center shop-message" id="shop-main" tabIndex={-1}>
        {kind === 'loading'
          ? <p role="status" className="shop-loading"><span className="shop-spinner" aria-hidden="true" />{title}…</p>
          : (
            <div role={kind === 'error' ? 'alert' : undefined}>
              <h1>{title}</h1>
              {body && <p className="shop-muted">{body}</p>}
              {onRetry && <button type="button" className="shop-btn" onClick={onRetry}>Try again</button>}
            </div>
          )}
      </main>
    </div>
  );
}

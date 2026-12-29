import { PageHead } from '../../components/PageHead';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { Banner } from '@storefront/ui';
import { DEMO_META } from '../../api/demo/profiles/meta';
import { isDemoSlug } from '../../api/demo/profiles';
import { useSession } from '../../state/session';
import { Brand } from './Auth';

function Frame({ children, title, lead }: { children: React.ReactNode; title: string; lead?: string }) {
  return (
    <main className="auth-wrap demo-picker" id="main">
      <div className="demo-picker-inner">
        <Brand />
        <PageHead art="store" title={title} subtitle={lead} />
        {children}
        <p className="sf-hint">Each shop is sample data in an isolated sandbox inside your browser. No real sales, payments or customers.</p>
      </div>
    </main>
  );
}

const SignOutFirst = () => (
  <Banner tone="warn" title="Sign out of your account to try the demo">
    The demo never touches your real data, so it can't open while you are signed in. <Link className="link" to="/">Back to your workspace</Link>
  </Banner>
);

/** Route `/demo`: choose one of the sample shops. */
const shopPositions = {
  toys: '0 0', grocers: '50% 0', mall: '100% 0', pharmacy: '0 100%', electronics: '50% 100%',
};

export function DemoPicker() {
  const { status, mode } = useSession();
  if (status === 'ready' && mode === 'demo') return <Navigate to="/pos" replace />;
  if (status === 'ready') return <Frame title="Try a demo shop"><SignOutFirst /></Frame>;
  return (
    <Frame title="Try a demo shop" lead="Pick the kind of shop that looks most like yours. Each one opens ready to sell.">
      <ul className="demo-grid" aria-label="Demo shops">
        {DEMO_META.map((m) => (
          <li key={m.slug} className="demo-card">
            <span className="demo-shop-art" aria-hidden style={{ backgroundPosition: shopPositions[m.slug] }} />
            <h2 className="demo-card-title"><Link className="demo-card-link" to={`/demo/${m.slug}`} aria-describedby={`demo-${m.slug}-d`}>{m.name}</Link></h2>
            <span id={`demo-${m.slug}-d`} className="muted">{m.tagline}</span>
            <span className="demo-chips">{m.highlights.map((h) => <span key={h} className="demo-chip">{h}</span>)}</span>
            <span className="demo-card-foot"><span>{m.orders} orders</span><span className="demo-open" aria-hidden>Open shop <ArrowRight size={16} /></span></span>
            {/* A plain link on purpose: the public shop is a separate entry, not a route of this app. It sits above the card's click area. */}
            <a className="link demo-card-shoplink" href={`/shop/demo/${m.slug}`} aria-label={`Visit the demo shop for ${m.name}`}>Visit the demo shop</a>
          </li>
        ))}
      </ul>
      <aside className="demo-shop-link" aria-label="Public demo shop">
        <p className="muted">Want to see the customer side? Every shop above has its own made-up online shop. Place an order there, then open that shop here and find it under Online orders. Nothing you do is ordered or paid for.</p>
      </aside>
    </Frame>
  );
}

/** Only a path inside this app: one leading slash, then no second slash, backslash or scheme. Anything else lands on the register. */
export function safeNext(next: string | null): string | null {
  if (!next || !/^\/(?![/\\])[\w\-./?=&%#]*$/.test(next)) return null;
  return next;
}

/** Route `/demo/:slug`: starts that shop's sandbox and lands on the register (or on a safe `?next=` page inside the app). */
export function DemoShopRoute() {
  const { slug = '' } = useParams();
  const [search] = useSearchParams();
  const landing = safeNext(search.get('next')) ?? '/pos';
  const { status, mode, enterDemo } = useSession();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const started = useRef<string | null>(null);
  const valid = isDemoSlug(slug);
  const blocked = status === 'ready' && mode === 'live';
  const waiting = status === 'loading';

  useEffect(() => {
    if (!valid || blocked || waiting || started.current === slug) return;
    started.current = slug;
    enterDemo(slug).then(() => navigate(landing, { replace: true })).catch(() => setFailed(true));
  }, [valid, blocked, waiting, slug, enterDemo, navigate, landing]);

  if (!valid) return <Frame title="That demo shop doesn't exist"><Link className="link" to="/demo">See all demo shops</Link></Frame>;
  if (blocked) return <Frame title="Try a demo shop"><SignOutFirst /></Frame>;
  if (failed) return (
    <Frame title="We couldn't open this demo shop">
      <p className="muted">Check your connection and try again.</p>
      <Link className="link" to="/demo">See all demo shops</Link>
    </Frame>
  );
  return <Frame title="Opening your demo shop…"><p className="muted" role="status">Setting up sample products and sales history.</p></Frame>;
}

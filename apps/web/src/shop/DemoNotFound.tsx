import { useEffect } from 'react';
import { DemoBanner } from './components/DemoBanner';

/**
 * Shown for /shop/demo/<unknown>, and when a demo shop cannot be opened. It has no shop context on purpose: it never contacts
 * the live shop or any API, and it keeps the demo banner so the page is unmistakably a demo.
 */
export function DemoNotFound({ title = 'That demo shop doesn\u2019t exist', body = 'Pick one of the demo outlets instead.' }: { title?: string; body?: string } = {}) {
  useEffect(() => {
    document.documentElement.classList.add('shop-doc', 'shop-demo-doc');
    document.title = `[DEMO] ${title}`;
    return () => document.documentElement.classList.remove('shop-doc', 'shop-demo-doc');
  }, [title]);
  return (
    <div className="shop-root">
      <DemoBanner />
      <main className="shop-main shop-center shop-message" id="shop-main" tabIndex={-1}>
        <div>
          <h1>{title}</h1>
          <p className="shop-muted">{body}</p>
          <a className="shop-btn" href="/demo">See all demos</a>
        </div>
      </main>
    </div>
  );
}

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import type { ShopProduct } from '@storefront/contracts';
import { ProductCard } from './ProductCard';

/** A titled row that swipes, scrolls from the keyboard, or moves with its arrows. The arrows appear only when there is more to see. */
export function SwipeRow({ title, seeAllHref, children }: { title: string; seeAllHref?: string; children: ReactNode }) {
  const id = useId();
  const row = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const measure = useCallback(() => {
    const el = row.current;
    if (el) setEdge({ start: el.scrollLeft <= 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
  }, []);
  useEffect(() => {
    measure();
    if (!row.current || !('ResizeObserver' in window)) return;
    const sizes = new ResizeObserver(measure);
    sizes.observe(row.current);
    return () => sizes.disconnect();
  }, [measure, children]);

  const name = title.toLowerCase();
  const arrow = (label: string, atEnd: boolean, direction: -1 | 1) => (
    <button type="button" className="shop-icon-btn shop-row-arrow" aria-label={label} aria-disabled={atEnd || undefined}
      onClick={() => {
        if (atEnd) return;
        const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        row.current?.scrollBy({ left: direction * row.current.clientWidth, behavior: still ? 'auto' : 'smooth' });
      }}>
      {direction < 0 ? <ChevronLeft size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}
    </button>
  );
  return (
    <section aria-labelledby={id}>
      <div className="shop-section-row">
        <h2 id={id} className="shop-section-h">{title}</h2>
        <div className="shop-row-tools">
          {seeAllHref && <Link to={seeAllHref} className="shop-link" aria-label={`See all ${name}`}>See all</Link>}
          {!(edge.start && edge.end) && <>{arrow(`Previous ${name}`, edge.start, -1)}{arrow(`Next ${name}`, edge.end, 1)}</>}
        </div>
      </div>
      <ul ref={row} className="shop-row" aria-labelledby={id} tabIndex={0} onScroll={measure}>{children}</ul>
    </section>
  );
}

export function ProductRow({ title, products, seeAllHref }: { title: string; products: ShopProduct[]; seeAllHref?: string }) {
  return <SwipeRow title={title} seeAllHref={seeAllHref}>{products.map((p) => <li key={p.id}><ProductCard product={p} /></li>)}</SwipeRow>;
}

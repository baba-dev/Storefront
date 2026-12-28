import type { ReactNode } from 'react';

// Four columns and three rows of transparent illustrations.
const objects = [
  'store', 'printer', 'bags', 'scanner',
  'tags', 'boxes', 'van', 'cards',
  'chart', 'links', 'gears', 'basket',
] as const;
export type RetailObject = typeof objects[number];

export function CounterArt({ item }: { item: RetailObject }) {
  const index = objects.indexOf(item);
  const position = `${(index % 4) * 100 / 3}% ${Math.floor(index / 4) * 50}%`;
  return <span aria-hidden="true" className="counter-art" style={{ backgroundPosition: position }} />;
}

type HeadProps = {
  art: RetailObject | 'shopfront';
  eyebrow?: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
};

export function PageHead({ art, eyebrow, title, subtitle, actions }: HeadProps) {
  return (
    <header className="page-head illustrated" data-art={art}>
      <div className="head-copy">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="head-scene" aria-hidden="true">
        <span className="head-orbit" />
        {art === 'shopfront'
          ? <img src="/artwork/shopfront-v1.webp" width="1200" height="800" alt="" />
          : <CounterArt item={art} />}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

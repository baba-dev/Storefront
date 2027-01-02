import { useDemoControls } from '../shop-context';

/** Persistent, non-dismissible notice shown on every page of the demo shop. It has no close control on purpose. */
export function DemoBanner() {
  const demo = useDemoControls();
  return (
    <div className="shop-demo-banner" role="region" aria-label="Demo shop notice">
      <p className="shop-demo-banner-text">
        <strong>DEMO SHOP: orders are not real</strong>
        <span> Nothing here is ordered, charged or delivered.</span>
      </p>
      {/* Normal links, not router links: leaving the demo shop means leaving the shop entry. */}
      <span className="shop-demo-banner-links">
        {demo
          ? (<>
            <a className="shop-demo-banner-exit" href={`/demo/${demo.slug}`}>Open the register demo</a>
            <a className="shop-demo-banner-exit" href="/demo">All demos</a>
          </>)
          : <a className="shop-demo-banner-exit" href="/demo">Back to the demo picker</a>}
      </span>
    </div>
  );
}

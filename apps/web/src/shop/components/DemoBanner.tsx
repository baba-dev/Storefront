/** Persistent, non-dismissible notice shown on every page of the demo shop. It has no close control on purpose. */
export function DemoBanner() {
  return (
    <div className="shop-demo-banner" role="region" aria-label="Demo shop notice">
      <p className="shop-demo-banner-text">
        <strong>DEMO SHOP: orders are not real</strong>
        <span> Nothing here is ordered, charged or delivered.</span>
      </p>
      {/* A normal link, not a router link: leaving the demo means leaving the shop entry. */}
      <a className="shop-demo-banner-exit" href="/demo">Back to the demo picker</a>
    </div>
  );
}

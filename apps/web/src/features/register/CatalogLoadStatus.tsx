import { Banner, Button } from '@storefront/ui';

/** Honest progress for the background catalog load: silent when complete, a retry banner when it failed. */
export function CatalogLoadStatus({ complete, loadError, count, onRetry }: { complete: boolean; loadError: string | null; count: number; onRetry: () => void }) {
  if (complete) return null;
  if (loadError) {
    return (
      <Banner tone="warn" title="Catalog is incomplete." actions={<Button variant="secondary" onClick={onRetry}>Retry</Button>}>
        Some products have not loaded yet, so a scan or search may miss them. Showing {count} products.
      </Banner>
    );
  }
  return <div role="status" className="pos-catalog-status">Loading full catalog… {count} products</div>;
}

/** The message for a scan that matched nothing; while the catalog is still loading it must not claim the product is absent. */
export function scanMissMessage(code: string, catalogComplete: boolean): string {
  return catalogComplete ? `No product found for “${code}”.` : 'Catalog is still loading — rescan in a moment.';
}

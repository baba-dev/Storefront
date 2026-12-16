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

export type CatalogLoadState = 'loading' | 'failed' | 'complete';
export function catalogLoadState(data: { complete: boolean; loadError: string | null } | undefined): CatalogLoadState {
  if (!data || data.complete) return 'complete';
  return data.loadError ? 'failed' : 'loading';
}

/**
 * The message for a scan that matched nothing. `serverChecked` means the online lookup ran and found nothing, which is
 * authoritative whatever the local catalog state. Otherwise an unfinished catalog must not claim the product is absent.
 */
export function scanMissMessage(code: string, state: CatalogLoadState, serverChecked: boolean): string {
  if (serverChecked || state === 'complete') return `No product found for “${code}”.`;
  return state === 'failed' ? 'Catalog is incomplete — press Retry to finish loading it, then rescan.' : 'Catalog is still loading — rescan in a moment.';
}

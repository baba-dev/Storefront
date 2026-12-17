import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CatalogLoadStatus, catalogLoadState, scanMissMessage } from './CatalogLoadStatus';

describe('CatalogLoadStatus', () => {
  it('renders nothing once the catalog is complete', () => {
    const { container } = render(<CatalogLoadStatus complete loadError={null} count={120} onRetry={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a polite status with the running count while the rest loads', () => {
    render(<CatalogLoadStatus complete={false} loadError={null} count={100} onRetry={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading full catalog… 100 products');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('offers Retry when the rest of the catalog failed to load', async () => {
    const onRetry = vi.fn();
    render(<CatalogLoadStatus complete={false} loadError="network down" count={100} onRetry={onRetry} />);
    expect(screen.getByText('Catalog is incomplete.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('scanMissMessage', () => {
  it('says the catalog is still loading only when the server could not be asked', () => {
    expect(scanMissMessage('8901234', 'loading', false)).toBe('Catalog is still loading — rescan in a moment.');
  });
  it('trusts the server: an online lookup that found nothing means no product, even mid-load', () => {
    expect(scanMissMessage('8901234', 'loading', true)).toBe('No product found for “8901234”.');
    expect(scanMissMessage('8901234', 'failed', true)).toBe('No product found for “8901234”.');
  });
  it('points to Retry when the catalog failed to finish and the server could not be asked', () => {
    expect(scanMissMessage('8901234', 'failed', false)).toBe('Catalog is incomplete — press Retry to finish loading it, then rescan.');
  });
  it('keeps the existing not-found wording once the catalog is complete', () => {
    expect(scanMissMessage('8901234', 'complete', false)).toBe('No product found for “8901234”.');
  });
});

describe('catalogLoadState', () => {
  it('maps catalog data to loading, failed or complete', () => {
    expect(catalogLoadState({ complete: true, loadError: null })).toBe('complete');
    expect(catalogLoadState({ complete: false, loadError: null })).toBe('loading');
    expect(catalogLoadState({ complete: false, loadError: 'x' })).toBe('failed');
    expect(catalogLoadState(undefined)).toBe('complete');
  });
});

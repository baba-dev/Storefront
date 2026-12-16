import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CatalogLoadStatus, scanMissMessage } from './CatalogLoadStatus';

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
  it('says the catalog is still loading instead of claiming the product does not exist', () => {
    expect(scanMissMessage('8901234', false)).toBe('Catalog is still loading — rescan in a moment.');
  });
  it('keeps the existing not-found wording once the catalog is complete', () => {
    expect(scanMissMessage('8901234', true)).toBe('No product found for “8901234”.');
  });
});

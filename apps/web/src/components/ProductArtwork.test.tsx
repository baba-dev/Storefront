import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProductArtwork } from './ProductArtwork';
const session = vi.hoisted(() => ({ mode: 'live' }));
vi.mock('../state/session', () => ({ useSession: () => session }));
const variantId = '00000000-0000-4000-8000-000000000201';
describe('product imagery boundaries', () => {
  it('never displays demo artwork in a live session, even for a matching ID', () => {
    session.mode = 'live';
    const { container } = render(<ProductArtwork name="Wireless earbuds" variantId={variantId} />);
    expect(container.querySelector('.product-art-demo')).toBeNull();
    expect(container.querySelector('.product-art-fallback')).not.toBeNull();
  });
  it('uses sample artwork only for known demo variants', () => {
    session.mode = 'demo';
    const { container, rerender } = render(<ProductArtwork name="Earbuds" variantId={variantId} />);
    expect(container.querySelector('.product-art-demo')).not.toBeNull();
    rerender(<ProductArtwork name="Merchant item" variantId="another-tenant-201" />);
    expect(container.querySelector('.product-art-demo')).toBeNull();
  });
  it('recovers from failed photos and tries a newly supplied URL', () => {
    session.mode = 'live';
    const { container, rerender } = render(<ProductArtwork name="Mug" imageUrl="/missing.webp" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('.product-art-fallback')).not.toBeNull();
    rerender(<ProductArtwork name="Mug" imageUrl="/replacement.webp" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/replacement.webp');
  });
});

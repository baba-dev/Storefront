import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopConfig, ShopProduct } from '@storefront/contracts';
import { useCart } from '../cart';
import { ShopConfigContext } from '../shop-context';
import { ProductCard } from './ProductCard';
import { StockBadge } from './StockBadge';

const config: ShopConfig = { name: 'Shop', currency: 'INR', deliveryFeeMinor: 0, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, heroTitle: '', heroTagline: '', contactText: '', policyText: '' };
const V1 = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const V2 = '1c0f6a64-6f1e-4b8e-8f5b-0d7f0a5b0c11';
const P1 = '5a4f3b52-0a43-4b1d-9b7b-3a1c3a8a7d22';

const variant = (over: Partial<ShopProduct['variants'][number]> = {}): ShopProduct['variants'][number] =>
  ({ id: V1, name: 'Red', priceMinor: 249900, taxMode: 'inclusive', taxRateBps: 0, stock: 'in_stock', sellable: true, ...over });
const product = (over: Partial<ShopProduct> = {}): ShopProduct =>
  ({ id: P1, name: 'Wooden train', description: null, categoryId: null, imageUrl: null, currency: 'INR', fromPriceMinor: 249900, featured: false, variants: [variant()], ...over });

const TRAINS = '7d9f3b52-0a43-4b1d-9b7b-3a1c3a8a7d22';
function show(p: ShopProduct) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['shop', 'categories'], [{ id: TRAINS, name: 'Soft toys' }]);
  return render(<QueryClientProvider client={client}><MemoryRouter><ShopConfigContext.Provider value={config}><ProductCard product={p} /></ShopConfigContext.Provider></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => useCart.setState({ lines: [] }));

describe('StockBadge', () => {
  it.each([['in_stock', 'In stock'], ['low', 'Only a few left'], ['out', 'Out of stock']] as const)('%s reads "%s" and never shows a number', (stock, text) => {
    const { container } = render(<StockBadge stock={stock} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\d/);
  });
});

describe('ProductCard', () => {
  it('without a photo, pictures the category and says so, so it is not taken for the product itself', () => {
    show(product({ categoryId: TRAINS }));
    expect(screen.getByText('Soft toys')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Wooden train' })).toBeInTheDocument();
  });
  it('with a photo, shows no category caption', () => {
    show(product({ categoryId: TRAINS, imageUrl: '/api/v1/shop/media/x' }));
    expect(screen.queryByText('Soft toys')).toBeNull();
  });
  it('shows the name, a "from" price formatted from minor units, and the stock badge', () => {
    show(product({ variants: [variant(), variant({ id: V2, name: 'Blue', priceMinor: 299900 })] }));
    expect(screen.getByRole('link', { name: 'Wooden train' })).toHaveAttribute('href', `/p/${P1}`);
    expect(screen.getByText(/from/i).parentElement).toHaveTextContent('₹2,499.00');
    expect(screen.getByText('In stock')).toBeInTheDocument();
  });

  it('shows a plain price when there is a single variant', () => {
    show(product());
    expect(screen.queryByText('from')).toBeNull();
    expect(screen.getByText('₹2,499.00')).toBeInTheDocument();
  });

  it('uses a lazy, sized image when there is one and a decorative placeholder when not', () => {
    const { container, unmount } = show(product({ imageUrl: '/api/v1/shop/media/x' }));
    const img = container.querySelector('img')!;
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(img).toHaveAttribute('width');
    expect(img).toHaveAttribute('height');
    unmount();
    const again = show(product());
    expect(again.container.querySelector('img')).toBeNull();
    expect(again.container.querySelector('.shop-card-ph')).toHaveAttribute('aria-hidden', 'true');
  });

  it('adds the variant to the cart and announces it politely', async () => {
    show(product());
    await userEvent.click(screen.getByRole('button', { name: 'Add to cart Wooden train' }));
    expect(useCart.getState().lines).toEqual([{ variantId: V1, quantity: 1, productId: P1 }]);
    expect(screen.getByRole('status')).toHaveTextContent('Added Wooden train to cart');
  });

  it('does not claim "Added" when the cart is full, and says so honestly', async () => {
    useCart.setState({ lines: Array.from({ length: 30 }, (_, i) => ({ variantId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, quantity: 1 })) });
    show(product());
    await userEvent.click(screen.getByRole('button', { name: 'Add to cart Wooden train' }));
    expect(useCart.getState().lines).toHaveLength(30);
    expect(screen.getByRole('status')).toHaveTextContent(/cart is full/i);
    expect(screen.getByRole('status')).not.toHaveTextContent(/^Added/);
  });

  it('keeps one always-mounted live region and fills it after a click', async () => {
    show(product());
    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('');
    await userEvent.click(screen.getByRole('button', { name: 'Add to cart Wooden train' }));
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Added Wooden train to cart');
  });

  it('shows "Available in store" and no add button for a non-sellable variant', () => {
    show(product({ variants: [variant({ sellable: false })] }));
    expect(screen.getByText('Available in store')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add to cart/ })).toBeNull();
  });

  it('disables add with aria-disabled and says why when out of stock', async () => {
    show(product({ variants: [variant({ stock: 'out' })] }));
    const add = screen.getByRole('button', { name: 'Add to cart Wooden train' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription(/out of stock/i);
    await userEvent.click(add);
    expect(useCart.getState().lines).toEqual([]);
  });

  it('links to the product page to choose when there are several variants', () => {
    show(product({ variants: [variant(), variant({ id: V2, name: 'Blue', priceMinor: 299900 })] }));
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Choose options for Wooden train' })).toHaveAttribute('href', `/p/${P1}`);
  });

  it('flags tax-exclusive prices honestly', () => {
    show(product({ variants: [variant({ taxMode: 'exclusive', taxRateBps: 1800 })] }));
    expect(screen.getByText('+ tax')).toBeInTheDocument();
  });
});

describe('quick view', () => {
  const two = product({ name: 'Bunny Plush', description: 'Very soft.', variants: [variant(), variant({ id: V2, name: 'Blue', priceMinor: 299900 })] });
  it('lets the shopper choose and add without leaving the page, then returns to where they were', async () => {
    const u = userEvent.setup();
    show(two);
    const open = screen.getByRole('button', { name: 'Quick view of Bunny Plush' });
    await u.click(open);
    const view = screen.getByRole('dialog', { name: 'Bunny Plush' });
    expect(within(view).getByText('Very soft.')).toBeInTheDocument();
    await u.click(within(view).getByRole('radio', { name: /Blue/ }));
    expect(within(view).getByTestId('price')).toHaveTextContent('\u20b92,999.00');
    await u.click(within(view).getByRole('button', { name: 'Add to cart' }));
    expect(useCart.getState().lines).toMatchObject([{ variantId: V2, quantity: 1 }]);
    expect(within(view).getByRole('link', { name: 'See full details' })).toHaveAttribute('href', `/p/${P1}`);
    await u.click(within(view).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(open).toHaveFocus();
  });
  it('cannot add something that is out of stock', async () => {
    const u = userEvent.setup();
    show(product({ variants: [variant({ stock: 'out' })] }));
    await u.click(screen.getByRole('button', { name: 'Quick view of Wooden train' }));
    const add = within(screen.getByRole('dialog')).getByRole('button', { name: /Add to cart/ });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    await u.click(add);
    expect(useCart.getState().lines).toEqual([]);
  });
});

describe('after adding', () => {
  it('ticks the button briefly while its name stays the same', async () => {
    const u = userEvent.setup();
    show(product());
    const add = screen.getByRole('button', { name: 'Add to cart Wooden train' });
    await u.click(add);
    expect(within(add).getByText('Added')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add to cart Wooden train' })).toBe(add);
    await vi.waitFor(() => expect(within(add).queryByText('Added')).toBeNull(), { timeout: 2500 });
  });
});

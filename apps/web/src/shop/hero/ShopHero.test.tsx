import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopConfig, ShopProduct } from '@storefront/contracts';
import { ShopConfigContext } from '../shop-context';
import { ShopHero } from './ShopHero';

type Options = { dark: boolean; compact: boolean; onLost: () => void };
const createHeroScene = vi.hoisted(() => vi.fn());
vi.mock('./hero-scene', () => ({ createHeroScene }));
const scene = { setPointer: vi.fn(), setScroll: vi.fn(), setDark: vi.fn(), setRunning: vi.fn(), destroy: vi.fn() };

const config: ShopConfig = { name: 'Corner Shop', currency: 'INR', deliveryFeeMinor: 0, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true, upiEnabled: false, heroTitle: '', heroTagline: '', contactText: 'Call 98765', policyText: '' };
function show(over: Partial<ShopConfig> = {}, featured: unknown[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(['shop', 'products', 'featured'], { products: featured as ShopProduct[], cursor: null });
  return render(<QueryClientProvider client={client}><MemoryRouter><ShopConfigContext.Provider value={{ ...config, ...over }}><ShopHero /></ShopConfigContext.Provider></MemoryRouter></QueryClientProvider>);
}
const hero = () => screen.getByRole('heading', { level: 1 }).closest('section')!;

beforeEach(() => {
  Object.values(scene).forEach((f) => f.mockReset()); createHeroScene.mockReset(); createHeroScene.mockResolvedValue(scene);
  vi.stubGlobal('WebGL2RenderingContext', class {});
  vi.stubGlobal('requestIdleCallback', (run: () => void) => { run(); return 1; }); vi.stubGlobal('cancelIdleCallback', () => undefined);
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('hero words', () => {
  it('welcomes shoppers with the business name when there is no headline', () => {
    show();
    expect(screen.getByText('Welcome to')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Corner Shop' })).toBeInTheDocument();
  });
  it('leads with the merchant\'s headline and keeps the business name above it', () => {
    show({ heroTitle: 'Play more', heroTagline: 'Toys that last' });
    expect(screen.getByRole('heading', { level: 1, name: 'Play more' })).toBeInTheDocument();
    expect(screen.getByText('Corner Shop')).toBeInTheDocument();
    expect(screen.queryByText('Welcome to')).toBeNull();
    expect(screen.getByText('Toys that last')).toBeInTheDocument();
  });
  it('leaves contact details to the footer', () => {
    show();
    expect(hero()).not.toHaveTextContent('Call 98765');
  });
  it('links to featured products only when there are some', () => {
    show().unmount();
    expect(screen.queryByRole('link', { name: 'See featured' })).toBeNull();
    show({}, [{ id: 'x' }]);
    expect(screen.getByRole('link', { name: 'See featured' })).toHaveAttribute('href', '/products?featured=1');
  });
});

describe('hero animation', () => {
  it('starts after the words are up, and can be paused and played', async () => {
    show(); const u = userEvent.setup();
    expect(hero()).toHaveAttribute('data-hero', 'still');
    await waitFor(() => expect(hero()).toHaveAttribute('data-hero', 'webgl'));
    await u.click(screen.getByRole('button', { name: 'Pause animation' }));
    expect(scene.setRunning).toHaveBeenLastCalledWith(false);
    await u.click(screen.getByRole('button', { name: 'Play animation' }));
    expect(scene.setRunning).toHaveBeenLastCalledWith(true);
  });
  it('keeps the still picture and offers no pause button when the scene cannot start', async () => {
    createHeroScene.mockResolvedValue(null);
    show();
    await waitFor(() => expect(createHeroScene).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(hero()).toHaveAttribute('data-hero', 'still');
    expect(screen.queryByRole('button', { name: /animation/ })).toBeNull();
  });
  it('keeps the still picture when the scene fails to load', async () => {
    createHeroScene.mockRejectedValue(new Error('offline'));
    show();
    await waitFor(() => expect(createHeroScene).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(hero()).toHaveAttribute('data-hero', 'still');
  });
  it('goes back to the still picture if the graphics context is lost', async () => {
    show();
    await waitFor(() => expect(hero()).toHaveAttribute('data-hero', 'webgl'));
    act(() => (createHeroScene.mock.calls[0]![1] as Options).onLost());
    expect(hero()).toHaveAttribute('data-hero', 'still');
    expect(screen.queryByRole('button', { name: /animation/ })).toBeNull();
    expect(scene.destroy).toHaveBeenCalledTimes(1);
  });
  it('shuts a scene down when the shopper left while it was loading', async () => {
    let ready: (s: typeof scene) => void = () => undefined;
    createHeroScene.mockReturnValue(new Promise((resolve) => { ready = resolve; }));
    const { unmount } = show();
    await waitFor(() => expect(createHeroScene).toHaveBeenCalled());
    unmount();
    await act(async () => { ready(scene); await Promise.resolve(); });
    expect(scene.destroy).toHaveBeenCalledTimes(1);
  });
  it('never loads the scene for shoppers who asked for less motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener: () => undefined, removeEventListener: () => undefined }));
    show();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(createHeroScene).not.toHaveBeenCalled();
  });
});

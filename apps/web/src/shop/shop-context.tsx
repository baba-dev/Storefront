import { createContext, useCallback, useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ShopConfig } from '@storefront/contracts';
import { formatMoney } from '../lib/money';
import type { DemoShopSlug } from '../lib/demo-shop-slugs';
import { shopApi, type ShopApi } from './shop-api';

export const ShopConfigContext = createContext<ShopConfig | null>(null);

/** The loaded shop configuration. Only valid below the shell, which renders children once config has loaded. */
export function useShopConfig(): ShopConfig {
  const config = useContext(ShopConfigContext);
  if (!config) throw new Error('useShopConfig must be used inside the shop shell');
  return config;
}

/** Formats minor units in the shop's currency. */
export function useShopMoney() {
  const { currency } = useShopConfig();
  return useCallback((minor: number) => formatMoney(minor, currency), [currency]);
}

/** What the pages need to run as the demo shop; absent for the live shop. */
export type DemoControls = { slug: DemoShopSlug; outletName: string };
export type ShopBackend = { api: ShopApi; demo: DemoControls | null };

/** Defaults to the real client: only ShopApp, on an explicit /shop/demo path, ever provides the demo backend. */
export const ShopBackendContext = createContext<ShopBackend>({ api: shopApi, demo: null });
export const useShopApi = (): ShopApi => useContext(ShopBackendContext).api;
export const useDemoControls = (): DemoControls | null => useContext(ShopBackendContext).demo;
export const useIsDemoShop = (): boolean => useContext(ShopBackendContext).demo !== null;

/** Every page that names or lists categories shares this one query. */
export function useShopCategories() {
  const api = useShopApi();
  return useQuery({ queryKey: ['shop', 'categories'], queryFn: ({ signal }) => api.categories(signal) });
}
export function useCategoryName(id: string | null): string | null {
  return useShopCategories().data?.find((c) => c.id === id)?.name ?? null;
}
/** Shared by everything that mentions featured products. An extra: if it fails, the page simply goes without. */
export function useFeaturedProducts() {
  const api = useShopApi();
  return useQuery({ queryKey: ['shop', 'products', 'featured'], queryFn: ({ signal }) => api.products({ featured: true, limit: 12 }, signal), retry: false });
}

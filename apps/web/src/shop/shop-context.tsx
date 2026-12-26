import { createContext, useCallback, useContext } from 'react';
import type { ShopConfig } from '@storefront/contracts';
import { formatMoney } from '../lib/money';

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

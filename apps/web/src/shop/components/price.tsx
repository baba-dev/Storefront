import type { ShopVariant } from '@storefront/contracts';

/** True when the shown price excludes tax that will be added at checkout. */
export const addsTax = (v: Pick<ShopVariant, 'taxMode' | 'taxRateBps'>) => v.taxMode === 'exclusive' && v.taxRateBps > 0;
/** True when tax is already part of the shown price. */
export const includesTax = (v: Pick<ShopVariant, 'taxMode' | 'taxRateBps'>) => v.taxMode === 'inclusive' && v.taxRateBps > 0;

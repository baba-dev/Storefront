import type { Api } from '../../api';
import { generateStoreCode } from '../../lib/scan/store-code';

export class UpgradeChangedError extends Error {
  constructor() { super('This code changed since this page loaded. Reload the list and check it before upgrading.'); this.name = 'UpgradeChangedError'; }
}

/**
 * Replaces a legacy main code with a new store code. The old code is added as an alternate first, so a failure after that
 * step leaves both scanning to the variant. The variant is re-read first: if its main code is no longer the one the caller
 * saw (another device changed it), nothing is written, so a code that is already on printed labels is never replaced.
 */
export async function upgradeLegacyCode(api: Pick<Api, 'getProduct' | 'addVariantBarcodeAlias' | 'updateVariant'>, productId: string, variantId: string, seenCode: string): Promise<{ next: string }> {
  const fresh = (await api.getProduct(productId)).variants.find((v) => v.id === variantId);
  if (!fresh || fresh.barcode !== seenCode) throw new UpgradeChangedError();
  const next = generateStoreCode();
  await api.addVariantBarcodeAlias(variantId, seenCode, 'auto');
  await api.updateVariant(variantId, { barcode: next });
  return { next };
}

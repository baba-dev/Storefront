import { scanCodeKey } from '@storefront/domain';
import type { Api, Product } from '../../api';
import { StorefrontApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { classifyCode } from '../../lib/scan/classify';

export type LinkErrorCode = 'INVALID_CODE' | 'RESERVED_CODE' | 'CODE_IN_USE' | 'ALIAS_LIMIT' | 'RELOAD' | 'OFFLINE' | 'FAILED';
export class LinkError extends Error {
  constructor(readonly code: LinkErrorCode, message: string) { super(message); this.name = 'LinkError'; }
}

type VariantRef = { id: string; productId?: string; barcode?: string | null; barcodeAliases?: string[] };

/** Who already owns this code (main, alternate or SKU) among the loaded products, optionally ignoring one variant. */
export function findCodeOwner(code: string, products: readonly Product[], selfVariantId?: string): { productName: string; variantId: string } | null {
  const key = scanCodeKey(code.trim());
  if (!key) return null;
  for (const p of products) for (const v of p.variants) {
    if (v.id === selfVariantId) continue;
    if ([v.sku, v.barcode, ...(v.barcodeAliases ?? [])].some((c) => c && scanCodeKey(c) === key)) return { productName: p.name, variantId: v.id };
  }
  return null;
}

/** PLUs (5 digits) of weighted variants: a valid EAN-13 shaped like their scale label can never be linked as a product code. */
export function weightedPluSet(products: readonly Product[]): Set<string> {
  const out = new Set<string>();
  for (const p of products) if (p.active) for (const v of p.variants) if (v.measurementMode === 'weighted' && v.scalePlu) out.add(v.scalePlu);
  return out;
}

/** First code becomes the main barcode, later ones alternates. Idempotent; never changes any other field. */
export async function linkCode(api: Pick<Api, 'updateVariant' | 'addVariantBarcodeAlias'> & Partial<Pick<Api, 'getProduct'>>, code: string, given: VariantRef, weightedPlus?: ReadonlySet<string>): Promise<{ role: 'main' | 'alternate' }> {
  const info = classifyCode(code, { weightedPlus });
  if (info.kind === 'invalid') throw new LinkError('INVALID_CODE', info.message);
  if (!info.canLink) throw new LinkError('RESERVED_CODE', info.message);
  const key = scanCodeKey(code);
  // The cached catalog can be minutes old: read the variant again so a main code set on another device is never replaced.
  let variant: VariantRef = given;
  if (given.productId && api.getProduct) {
    try { variant = (await api.getProduct(given.productId)).variants.find((v) => v.id === given.id) ?? given; } catch (e) { throw toLinkError(e); }
  }
  if (variant.barcode && scanCodeKey(variant.barcode) === key) return { role: 'main' };
  if ((variant.barcodeAliases ?? []).some((a) => scanCodeKey(a) === key)) return { role: 'alternate' };
  try {
    if (!variant.barcode) { await api.updateVariant(variant.id, { barcode: code }); return { role: 'main' }; }
    await api.addVariantBarcodeAlias(variant.id, code, 'auto');
    return { role: 'alternate' };
  } catch (e) {
    throw toLinkError(e);
  }
}

function toLinkError(e: unknown): LinkError {
  if (e instanceof StorefrontApiError) {
    if (e.status === 0) return new LinkError('OFFLINE', 'You appear to be offline. Linking needs a connection.');
    if (e.code === 'SCAN_ALIAS_LIMIT') return new LinkError('ALIAS_LIMIT', 'This product already has the maximum of 20 alternate barcodes.');
    if (e.code === 'RELOAD_REQUIRED') return new LinkError('RELOAD', 'The catalog changed elsewhere while you were linking. Refresh the page, check the product, and scan again.');
    if (e.status === 409) return new LinkError('CODE_IN_USE', 'Another product already uses this code.');
  }
  return new LinkError('FAILED', describeError(e).message);
}

/** `return` comes from the URL: only same-app absolute paths are allowed. */
export function safeReturnTo(raw: string | null | undefined): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f]/.test(raw)) return null;
  return raw;
}

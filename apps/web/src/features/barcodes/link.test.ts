import { describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../lib/api';
import { LinkError, findCodeOwner, linkCode, safeReturnTo, weightedPluSet } from './link';

const mk = () => ({ updateVariant: vi.fn().mockResolvedValue({}), addVariantBarcodeAlias: vi.fn().mockResolvedValue({ barcode: 'x' }) });
const asApi = (a: ReturnType<typeof mk>) => a as never;
const CODE = '4006381333931';

describe('linkCode with a stale cache', () => {
  it('re-reads the variant first: a main code set elsewhere makes this one an alternate, never replacing the main', async () => {
    const api = { ...mk(), getProduct: vi.fn().mockResolvedValue({ id: 'p1', variants: [{ id: 'v1', barcode: 'SET-ELSEWHERE', barcodeAliases: [] }] }) };
    expect(await linkCode(asApi(api as never), CODE, { id: 'v1', productId: 'p1', barcode: null })).toEqual({ role: 'alternate' });
    expect(api.updateVariant).not.toHaveBeenCalled(); expect(api.addVariantBarcodeAlias).toHaveBeenCalledWith('v1', CODE, 'auto');
  });
});

describe('linkCode', () => {
  it('first code becomes the main barcode', async () => {
    const api = mk();
    expect(await linkCode(asApi(api), CODE, { id: 'v1', barcode: null })).toEqual({ role: 'main' });
    expect(api.updateVariant).toHaveBeenCalledWith('v1', { barcode: CODE }); expect(api.addVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('later codes become alternates (format auto)', async () => {
    const api = mk();
    expect(await linkCode(asApi(api), CODE, { id: 'v1', barcode: 'OLD-1' })).toEqual({ role: 'alternate' });
    expect(api.addVariantBarcodeAlias).toHaveBeenCalledWith('v1', CODE, 'auto'); expect(api.updateVariant).not.toHaveBeenCalled();
  });
  it('is idempotent: a code the variant already has is success without a write', async () => {
    const api = mk();
    expect(await linkCode(asApi(api), CODE, { id: 'v1', barcode: CODE })).toEqual({ role: 'main' });
    expect(await linkCode(asApi(api), '0' + CODE.slice(0, 12), { id: 'v1', barcode: 'OLD', barcodeAliases: ['0' + CODE.slice(0, 12)] })).toEqual({ role: 'alternate' });
    expect(api.updateVariant).not.toHaveBeenCalled(); expect(api.addVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('refuses invalid and scale-like codes with no API call', async () => {
    const api = mk();
    await expect(linkCode(asApi(api), 'é', { id: 'v1', barcode: null })).rejects.toMatchObject({ code: 'INVALID_CODE' });
    await expect(linkCode(asApi(api), '2012345000018', { id: 'v1', barcode: null }, new Set(['12345']))).rejects.toMatchObject({ code: 'RESERVED_CODE' });
    expect(api.updateVariant).not.toHaveBeenCalled(); expect(api.addVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('maps conflicts, the alternate limit and offline to LinkError', async () => {
    const api = mk();
    api.updateVariant.mockRejectedValueOnce(new StorefrontApiError('SCAN_CODE_CONFLICT', 'dup', 409));
    await expect(linkCode(asApi(api), CODE, { id: 'v1', barcode: null })).rejects.toMatchObject({ code: 'CODE_IN_USE' });
    api.addVariantBarcodeAlias.mockRejectedValueOnce(new StorefrontApiError('SCAN_ALIAS_LIMIT', 'many', 409));
    await expect(linkCode(asApi(api), CODE, { id: 'v1', barcode: 'A1' })).rejects.toMatchObject({ code: 'ALIAS_LIMIT' });
    api.updateVariant.mockRejectedValueOnce(new StorefrontApiError('NETWORK_UNAVAILABLE', 'off', 0));
    const err = await linkCode(asApi(api), CODE, { id: 'v1', barcode: null }).catch((e) => e);
    expect(err).toBeInstanceOf(LinkError); expect(err.code).toBe('OFFLINE');
  });
});

describe('a 409 that is not a code conflict', () => {
  it('RELOAD_REQUIRED means the catalog changed elsewhere, not that another product owns the code', async () => {
    const api = mk();
    api.updateVariant.mockRejectedValueOnce(new StorefrontApiError('RELOAD_REQUIRED', 'Variant updated. Refresh the catalog to see it.', 409));
    const err = await linkCode(asApi(api), CODE, { id: 'v1', barcode: null }).catch((e) => e);
    expect(err).toBeInstanceOf(LinkError); expect(err.code).toBe('RELOAD'); expect(err.message).toMatch(/changed elsewhere|refresh/i);
    expect(err.message).not.toMatch(/another product/i);
  });
});

describe('weightedPluSet', () => {
  it('only counts weighted variants of active products', () => {
    const products = [
      { id: 'a', active: true, variants: [{ id: 'v1', measurementMode: 'weighted', scalePlu: '11111' }] },
      { id: 'b', active: false, variants: [{ id: 'v2', measurementMode: 'weighted', scalePlu: '22222' }] },
    ] as never;
    expect([...weightedPluSet(products)]).toEqual(['11111']);
  });
});

describe('helpers over the loaded catalog', () => {
  const products = [
    { id: 'p1', name: 'Mug', variants: [{ id: 'v1', name: 'Blue', sku: 'MUG-B', barcode: CODE, barcodeAliases: ['ALT-1'] }] },
    { id: 'p2', name: 'Rice', active: true, variants: [{ id: 'v2', name: 'Loose', sku: 'RICE', barcode: null, barcodeAliases: [], measurementMode: 'weighted', scalePlu: '12345' }] },
  ] as never;
  it('findCodeOwner matches main, alternate and SKU by scan key and can ignore the variant itself', () => {
    expect(findCodeOwner(CODE, products)).toEqual({ productName: 'Mug', variantId: 'v1' });
    expect(findCodeOwner('alt-1', products)?.variantId).toBe('v1');
    expect(findCodeOwner('mug-b', products)?.variantId).toBe('v1');
    expect(findCodeOwner(CODE, products, 'v1')).toBeNull();
    expect(findCodeOwner('nope', products)).toBeNull();
  });
  it('weightedPluSet lists PLUs of weighted variants only', () => expect([...weightedPluSet(products)]).toEqual(['12345']));
});

describe('safeReturnTo', () => {
  it('accepts in-app paths only (no open redirects)', () => {
    expect(safeReturnTo('/pos')).toBe('/pos'); expect(safeReturnTo('/inventory?x=1')).toBe('/inventory?x=1');
    for (const bad of ['//evil.com', 'https://evil.com', 'javascript:alert(1)', '', null, '/\\evil']) expect(safeReturnTo(bad as never)).toBeNull();
  });
});

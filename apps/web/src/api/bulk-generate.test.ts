import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../lib/api';
import { isStoreCode } from '../lib/scan/store-code';
import { demoApi, demoControls } from './demo/service';
import { liveApi } from './live';

const variantInput = (sku: string, extra: Record<string, unknown> = {}) => ({ name: 'Default', sku, barcode: null, priceMinor: 1000, costMinor: 0, currency: 'INR', trackStock: true, unit: 'pcs', ...extra });
const make = async (sku: string, extra: Record<string, unknown> = {}) => (await demoApi.createProduct({ name: 'P ' + sku, variants: [variantInput(sku, extra)] })).variants[0]!.id;

describe('demo generateVariantBarcodes', () => {
  beforeEach(() => { demoControls.reset(); demoControls.setRole('owner'); });
  it('gives each code-less variant its own store code', async () => {
    const [a, b] = [await make('BULK-A'), await make('BULK-B')];
    const res = await demoApi.generateVariantBarcodes([a, b]);
    expect(res.map((r) => r.status)).toEqual(['generated', 'generated']);
    expect(res.every((r) => isStoreCode(r.barcode!))).toBe(true); expect(res[0]!.barcode).not.toBe(res[1]!.barcode);
  });
  it('never touches a variant that already has a code, and a second run generates nothing', async () => {
    const a = await make('BULK-C'); const own = await make('BULK-D', { barcode: '4006381333931' });
    const first = await demoApi.generateVariantBarcodes([a, own]);
    expect(first.find((r) => r.variantId === own)).toEqual({ variantId: own, status: 'already_has_code', barcode: '4006381333931' });
    const again = await demoApi.generateVariantBarcodes([a, own]);
    expect(again.every((r) => r.status === 'already_has_code')).toBe(true);
    expect(again.find((r) => r.variantId === a)!.barcode).toBe(first.find((r) => r.variantId === a)!.barcode);
  });
  it('reports unknown and archived variants per id without failing the batch', async () => {
    const live = await make('BULK-E'); const gone = await make('BULK-F');
    const product = (await demoApi.listAllProducts()).find((p) => p.variants.some((v) => v.id === gone))!;
    await demoApi.updateProduct(product.id, { active: false });
    const res = await demoApi.generateVariantBarcodes([live, gone, 'nope']);
    expect(res.map((r) => r.status)).toEqual(['generated', 'inactive', 'not_found']);
  });
  it('accepts 1 to 100 ids only', async () => {
    await expect(demoApi.generateVariantBarcodes([])).rejects.toMatchObject({ status: 400 });
    await expect(demoApi.generateVariantBarcodes(Array.from({ length: 101 }, (_, i) => 'v' + i))).rejects.toMatchObject({ status: 400 });
  });
  it('needs catalog:write', async () => {
    const a = await make('BULK-G'); demoControls.setRole('cashier');
    await expect(demoApi.generateVariantBarcodes([a])).rejects.toMatchObject({ status: 403 });
  });
});

describe('live generateVariantBarcodes', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (status: number, body: unknown) => { const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })); vi.stubGlobal('fetch', f); return f; };
  it('posts the ids to the bulk endpoint and unwraps the results', async () => {
    const f = stub(200, { data: { results: [{ variantId: 'v1', status: 'generated', barcode: 'SF7K4Q9M2XB' }] } });
    expect(await liveApi.generateVariantBarcodes(['v1'])).toEqual([{ variantId: 'v1', status: 'generated', barcode: 'SF7K4Q9M2XB' }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url, 'http://x.test').pathname).toBe('/api/v1/variants/barcode/generate-bulk'); expect(init.method).toBe('POST'); expect(JSON.parse(String(init.body))).toEqual({ variantIds: ['v1'] });
  });
  it.each([404, 405, 501])('a %s from a server without the endpoint becomes UNSUPPORTED_FEATURE', async (status) => {
    stub(status, { error: { code: 'NOT_FOUND', message: 'nope' } });
    const err = await liveApi.generateVariantBarcodes(['v1']).catch((e) => e);
    expect(err).toBeInstanceOf(StorefrontApiError); expect(err).toMatchObject({ code: 'UNSUPPORTED_FEATURE', status: 501 });
  });
  it('other failures keep their own error', async () => {
    stub(500, { error: { code: 'INTERNAL', message: 'boom' } });
    expect(await liveApi.generateVariantBarcodes(['v1']).catch((e) => e)).toMatchObject({ status: 500 });
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { demoApi, demoControls } from './demo/service';
import { isStoreCode } from '../lib/scan/store-code';

const variantInput = (sku: string, extra: Record<string, unknown> = {}) => ({ name: 'Default', sku, barcode: null, priceMinor: 1000, costMinor: 0, currency: 'INR', trackStock: true, unit: 'pcs', ...extra }) as never;

describe('demo scan lookup order', () => {
  beforeEach(() => demoControls.reset());

  it('an exact barcode beats scale-label parsing (generated 20… code that matches a PLU)', async () => {
    // 2012345 + 00500 + check: valid EAN-13 shaped like a scale label for PLU 12345
    const body = '201234500050';
    const sum = [...body].reduce((n, ch, i) => n + Number(ch) * (i % 2 === 0 ? 1 : 3), 0);
    const code = body + String((10 - (sum % 10)) % 10);
    const weighed = await demoApi.createProduct({ name: 'Loose rice', variants: [variantInput('RICE-1', { trackStock: false })] });
    await demoApi.updateVariantMeasurement(weighed.variants[0]!.id, { mode: 'weighted', unit: 'kg', scalePlu: '12345', quantityStep: 5 });
    const own = await demoApi.createProduct({ name: 'Store item', variants: [variantInput('OWN-1', { barcode: code })] });
    const found = await demoApi.findVariantByCode(code);
    expect(found?.id).toBe(own.variants[0]!.id);
    expect(found?.selectedQuantity).toBeUndefined();
  });

  it('still resolves a real scale label when no exact code exists', async () => {
    const weighed = await demoApi.createProduct({ name: 'Loose rice', variants: [variantInput('RICE-2', { trackStock: false })] });
    await demoApi.updateVariantMeasurement(weighed.variants[0]!.id, { mode: 'weighted', unit: 'kg', scalePlu: '12345', quantityStep: 5 });
    const body = '201234500050';
    const sum = [...body].reduce((n, ch, i) => n + Number(ch) * (i % 2 === 0 ? 1 : 3), 0);
    const found = await demoApi.findVariantByCode(body + String((10 - (sum % 10)) % 10));
    expect(found?.id).toBe(weighed.variants[0]!.id);
    expect(found?.selectedQuantity).toBe(50);
  });

  it('generates a store code (SF…) instead of a legacy 20… EAN', async () => {
    const p = await demoApi.createProduct({ name: 'Fresh', variants: [variantInput('FRESH-1')] });
    const { barcode } = await demoApi.generateVariantBarcode(p.variants[0]!.id);
    expect(isStoreCode(barcode)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import type { Product, Variant } from '../../api';
import { LABEL_LIMIT, PRESETS, buildQueue, isLegacyStoreCode, labelProblem, paginate, variantIdsForSelection, type LabelItem } from './labels-model';

const item = (id: string, barcode: string | null): LabelItem => ({
  product: { id: 'p' + id, name: 'P' + id, active: true, variants: [] } as unknown as Product,
  variant: { id, name: 'Default', sku: 'S' + id, barcode, barcodeAliases: [], priceMinor: 100 } as unknown as Variant,
});

describe('labelProblem', () => {
  it('asks for a barcode when there is none', () => {
    expect(labelProblem(item('1', null), 'auto', 50)).toBe('Assign a barcode first.');
  });
  it('accepts a valid EAN-13 on the 50 mm roll but not the 38 mm one', () => {
    expect(labelProblem(item('1', '4006381333931'), 'auto', 50)).toBeNull();
    expect(labelProblem(item('1', '4006381333931'), 'auto', 38)).toMatch(/Choose a wider label/);
  });
  it('reports an 11-character store code that does not fit the 38 mm roll', () => {
    expect(labelProblem(item('1', 'SF7K4Q9M2XB'), 'auto', 38)).toMatch(/Choose a wider label/);
    expect(labelProblem(item('1', 'SF7K4Q9M2XB'), 'auto', 50)).toBeNull();
  });
  it('reports an invalid barcode for a forced symbology', () => {
    expect(labelProblem(item('1', 'ABC'), 'ean13', 50)).toEqual(expect.any(String));
  });
});

describe('buildQueue', () => {
  const items = [item('a', '4006381333931'), item('b', '5012345678900')];
  it('repeats each chosen item by its copies, in catalogue order', () => {
    const q = buildQueue(items, { a: 2, b: 1 });
    expect(q.total).toBe(3);
    expect(q.queue.map((i) => i.variant.id)).toEqual(['a', 'a', 'b']);
    expect(q.overLimit).toBe(false);
  });
  it('ignores zero and unknown copies', () => {
    expect(buildQueue(items, { a: 0, zzz: 4 }).total).toBe(0);
  });
  it('flags a batch over the limit and builds no queue', () => {
    const q = buildQueue(items, { a: LABEL_LIMIT, b: 1 });
    expect(q.overLimit).toBe(true);
    expect(q.total).toBe(LABEL_LIMIT + 1);
    expect(q.queue).toEqual([]);
  });
  it('allows exactly the limit', () => {
    expect(buildQueue(items, { a: LABEL_LIMIT }).overLimit).toBe(false);
  });
});

describe('paginate', () => {
  it('splits by columns x rows', () => {
    const queue = Array.from({ length: 30 }, (_, i) => item(String(i), '4006381333931'));
    const pages = paginate(queue, PRESETS.a4);
    expect(pages.map((p) => p.length)).toEqual([24, 6]);
    expect(paginate(queue.slice(0, 3), PRESETS.roll50).map((p) => p.length)).toEqual([1, 1, 1]);
    expect(paginate([], PRESETS.a4)).toEqual([]);
  });
});

describe('isLegacyStoreCode', () => {
  it('is true for a valid 20-prefix EAN-13 only', () => {
    expect(isLegacyStoreCode('2012345000018')).toBe(true);
    expect(isLegacyStoreCode('4006381333931')).toBe(false);
    expect(isLegacyStoreCode('SF7K4Q9M2XB')).toBe(false);
    expect(isLegacyStoreCode(null)).toBe(false);
  });
});

describe('variantIdsForSelection', () => {
  const products = Array.from({ length: 3 }, (_, i) => ({ id: 'p' + i, variants: Array.from({ length: 100 }, (_, j) => ({ id: `v${i}-${j}` })) })) as never;
  it('lists every variant of the selected products, in catalog order', () => {
    const r = variantIdsForSelection(products, new Set(['p1']), 200);
    expect(r.ids).toHaveLength(100); expect(r.ids[0]).toBe('v1-0'); expect(r.truncated).toBe(false);
  });
  it('caps at the handoff limit and says so', () => {
    const r = variantIdsForSelection(products, new Set(['p0', 'p1', 'p2']), 200);
    expect(r.ids).toHaveLength(200); expect(r.truncated).toBe(true);
  });
  it('an empty selection hands over nothing', () => {
    expect(variantIdsForSelection(products, new Set(), 200)).toEqual({ ids: [], truncated: false });
  });
});

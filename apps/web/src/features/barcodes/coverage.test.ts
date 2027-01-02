import { describe, expect, it } from 'vitest';
import { bulkTargets, classifyCoverage } from './coverage';

const v = (id: string, extra: Record<string, unknown> = {}) => ({ id, productId: 'p', name: 'Default', sku: 'SKU-' + id, barcode: null, barcodeAliases: [], priceMinor: 100, ...extra });
const p = (id: string, variants: unknown[], active = true) => ({ id, name: 'Product ' + id, active, variants });
const run = (products: unknown[]) => classifyCoverage(products as never);
const clsOf = (products: unknown[]) => Object.fromEntries(run(products).rows.map((r) => [r.variant.id, r.cls]));

describe('classifyCoverage', () => {
  it('missing means no primary code and no alternates', () => {
    expect(clsOf([p('a', [v('v1')])])).toEqual({ v1: 'missing' });
  });
  it('a variant with only an alternate code is alias-only, never missing', () => {
    const rows = run([p('a', [v('v1', { barcodeAliases: ['ALT-1'] })])]);
    expect(rows.rows[0]!.cls).toBe('alias-only'); expect(bulkTargets(rows.rows)).toEqual([]);
  });
  it('valid EAN-13 and store codes are ok; a 20… EAN-13 is legacy', () => {
    expect(clsOf([p('a', [v('v1', { barcode: '4006381333931' }), v('v2', { barcode: 'SF7K4Q9M2XB' }), v('v3', { barcode: '2012345000018' })])])).toEqual({ v1: 'ok', v2: 'ok', v3: 'legacy' });
  });
  it('a numeric code with a wrong check digit still scans as typed (Code 128), so it counts as having a code, with no alarm', () => {
    const rows = run([p('a', [v('v1', { barcode: '4006381333932' })])]);
    expect(rows.rows[0]!.cls).toBe('ok'); expect(rows.rows[0]!.note).toBeUndefined(); expect(rows.counts.problem).toBe(0);
  });
  it('a scale-like code is a problem with a note', () => {
    const rows = run([p('a', [v('v1', { barcode: '4006381333932' })]), p('w', [v('v2', { barcode: '2012345000018' }), v('v3', { measurementMode: 'weighted', scalePlu: '12345' })])]);
    const by = Object.fromEntries(rows.rows.map((r) => [r.variant.id, r]));
    expect(by.v1!.cls).toBe('ok');
    expect(by.v2!.cls).toBe('problem'); expect(by.v2!.note).toMatch(/scale/i);
  });
  it('the same code on two variants, or a code equal to another variant\'s alternate or SKU, is a duplicate that names the other product', () => {
    const rows = run([p('a', [v('v1', { barcode: '4006381333931' })]), p('b', [v('v2', { barcode: '4006381333931' }), v('v3', { barcode: 'DUP-ALT' }), v('v4', { barcodeAliases: ['dup-alt'] }), v('v5', { barcode: 'X-1' }), v('v6', { sku: 'x-1' })])]);
    const by = Object.fromEntries(rows.rows.map((r) => [r.variant.id, r]));
    expect(by.v1!.cls).toBe('duplicate'); expect(by.v1!.note).toContain('Product b'); expect(by.v2!.cls).toBe('duplicate');
    expect(by.v3!.cls).toBe('duplicate'); expect(by.v5!.cls).toBe('duplicate');
  });
  it('a variant whose own SKU equals its own barcode is not a duplicate', () => {
    expect(clsOf([p('a', [v('v1', { sku: 'MUG-1', barcode: 'MUG-1' })])])).toEqual({ v1: 'ok' });
  });
  it('inactive products are left out and counts add up to the total', () => {
    const r = run([p('a', [v('v1'), v('v2', { barcode: '4006381333931' })]), p('b', [v('v3')], false)]);
    expect(r.total).toBe(2); expect(Object.values(r.counts).reduce((a, b) => a + b, 0)).toBe(2);
    expect(r.counts.missing).toBe(1); expect(r.counts.ok).toBe(1);
  });
  it('bulkTargets lists missing variants in catalog order', () => {
    expect(bulkTargets(run([p('a', [v('v1'), v('v2', { barcode: '4006381333931' }), v('v3')])]).rows)).toEqual(['v1', 'v3']);
  });
  it('classifies 10 000 variants quickly', () => {
    const big = [p('a', Array.from({ length: 10000 }, (_, i) => v('v' + i, i % 2 ? { barcode: 'C-' + i } : {})))];
    const t = performance.now(); const r = run(big); expect(performance.now() - t).toBeLessThan(500); expect(r.total).toBe(10000);
  });
});

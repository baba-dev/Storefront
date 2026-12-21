import { describe, expect, it } from 'vitest';
import type { OrderLine, Receipt } from '../../api';
import { buildReceiptModel } from './model';
import { presetDefaults, type ReceiptPreset } from './template';

const line = (o: Partial<OrderLine> = {}): OrderLine => ({ id: 'l1', variantId: 'v1', name: 'Kettle', sku: 'K-1', quantity: 2, unitPriceMinor: 50000, discountMinor: 0, taxMinor: 9000, totalMinor: 100000, taxableMinor: 91000, imageUrl: 'https://img.test/k.png', shortDescription: '1.7L steel', ...o });
const receipt = (o: Partial<Receipt['order']> = {}): Receipt => ({
  order: { id: 'o1', number: 'R-1', storeId: 's', createdAt: '2026-12-01T10:00:00Z', status: 'completed', currency: 'INR', subtotalMinor: 100000, discountMinor: 0, taxMinor: 9000, totalMinor: 100000, lines: [line()], payments: [{ id: 'p1', method: 'cash', amountMinor: 100000 }], customerName: 'Asha', ...o },
  store: { name: 'Main', address: '1 Road', phone: '+91 111', email: 's@x.test', website: 'x.test' },
  organization: { name: 'Acme', receiptHeader: 'Acme Stores', taxId: 'GST1' }, printedAt: '2026-12-01T10:00:00Z',
});
const labelOf = (l: OrderLine) => ({ name: l.name, sku: l.sku });
const presets: ReceiptPreset[] = ['simple', 'beautiful', 'detailed'];

describe('buildReceiptModel', () => {
  it('Simple parity: title and totals order', () => {
    const m = buildReceiptModel(receipt({ discountMinor: 500, roundingMinor: 20 }), { ...presetDefaults('simple'), texts: { header: 'Acme Stores', footer: '', warrantyNotes: '', terms: '' } }, { labelOf });
    expect(m.header.title).toBe('Acme Stores');
    expect(m.totals.map((t) => t.label)).toEqual(['Subtotal', 'Discount', 'Tax', 'Rounding', 'TOTAL']);
    expect(buildReceiptModel(receipt(), presetDefaults('simple'), { labelOf }).totals.map((t) => t.label)).toEqual(['Subtotal', 'Tax', 'TOTAL']);
  });
  it.each(presets)('%s: refund payment and returned line keep sign and count', (p) => {
    const r = receipt({ lines: [line({ returnedQuantity: 1 })], payments: [{ id: 'p', method: 'cash', amountMinor: -50000 }] });
    const m = buildReceiptModel(r, presetDefaults(p), { labelOf });
    expect(m.payments[0]).toMatchObject({ refund: true, amountMinor: -50000 });
    expect(m.lines[0]!.returned).toBe(1);
  });
  it.each(presets)('%s: gift model leaks no price, image, tax, payment or qr', (p) => {
    const t = { ...presetDefaults(p), show: { ...presetDefaults(p).show, qr: true } };
    const m = buildReceiptModel(receipt(), t, { labelOf, gift: true, shareUrl: 'https://x.test/s#t' });
    expect(m.flags.gift).toBe(true);
    expect(m.lines.every((l) => l.unitPriceMinor === 0 && l.totalMinor === 0 && !l.imageUrl && !l.description)).toBe(true);
    expect(m.totals).toEqual([]);
    expect(m.payments).toEqual([]);
    expect(m.taxBreakdown).toBeUndefined();
    expect(m.footer.qrUrl).toBeUndefined();
  });
  it('toggles control images, contact and descriptions', () => {
    const t = presetDefaults('beautiful');
    const on = buildReceiptModel(receipt(), t, { labelOf });
    expect(on.lines[0]).toMatchObject({ imageUrl: 'https://img.test/k.png', description: '1.7L steel' });
    expect(on.header.contact).toEqual(['+91 111', 's@x.test', 'x.test']);
    const off = buildReceiptModel(receipt(), { ...t, show: { ...t.show, productImage: false, storeContact: false, productDescription: false } }, { labelOf });
    expect(off.lines[0]!.imageUrl).toBeUndefined();
    expect(off.lines[0]!.description).toBeUndefined();
    expect(off.header.contact).toEqual([]);
  });
  it('groups tax breakdown by percent only when all taxed lines have taxableMinor', () => {
    const t = presetDefaults('detailed');
    expect(buildReceiptModel(receipt(), t, { labelOf }).taxBreakdown).toEqual([{ ratePct: 10, taxableMinor: 91000, taxMinor: 9000 }]);
    const r = receipt({ lines: [line(), line({ id: 'l2', taxableMinor: undefined })] });
    expect(buildReceiptModel(r, t, { labelOf }).taxBreakdown).toBeUndefined();
  });
  it('builds warranty text from the earliest serial expiry', () => {
    const l = line({ serials: [{ id: 's1', identifier: 'A', kind: 'serial', status: 'sold', warrantyExpiresAt: '2027-06-01T00:00:00Z' }, { id: 's2', identifier: 'B', kind: 'serial', status: 'sold', warrantyExpiresAt: '2027-03-01T00:00:00Z' }] });
    const m = buildReceiptModel(receipt({ lines: [l] }), presetDefaults('detailed'), { labelOf });
    expect(m.lines[0]!.warranty).toContain(new Date('2027-03-01T00:00:00Z').toLocaleDateString());
    expect(buildReceiptModel(receipt({ lines: [l] }), presetDefaults('simple'), { labelOf }).lines[0]!.warranty).toBeUndefined();
  });
  it('hides payments when the toggle is off', () => {
    const t = presetDefaults('simple');
    expect(buildReceiptModel(receipt(), { ...t, show: { ...t.show, payments: false } }, { labelOf }).payments).toEqual([]);
  });
  it('only sets qrUrl when enabled and a share url exists', () => {
    const t = { ...presetDefaults('detailed'), show: { ...presetDefaults('detailed').show, qr: true } };
    expect(buildReceiptModel(receipt(), t, { labelOf, shareUrl: 'https://x.test/s' }).footer.qrUrl).toBe('https://x.test/s');
    expect(buildReceiptModel(receipt(), t, { labelOf }).footer.qrUrl).toBeUndefined();
  });
  it('passes demo and provisional flags through', () => {
    const m = buildReceiptModel(receipt(), presetDefaults('simple'), { labelOf, demo: true, provisionalLabel: 'PROVISIONAL' });
    expect(m.flags).toMatchObject({ demo: true, provisionalLabel: 'PROVISIONAL', gift: false });
  });
});

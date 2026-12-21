import { describe, expect, it } from 'vitest';
import type { OrderLine, Receipt } from '../../api';
import { buildReceiptEscPos } from '../escpos';
import { receiptText } from '../receipt-text';
import { presetDefaults, resolveTemplate } from './template';

const fmt = (m: number) => `INR ${(m / 100).toFixed(2)}`;
const line = (o: Partial<OrderLine> = {}): OrderLine => ({ id: 'l1', variantId: 'v1', name: 'Kettle', sku: 'K-1', quantity: 2, unitPriceMinor: 50000, discountMinor: 0, taxMinor: 9000, totalMinor: 100000, taxableMinor: 91000, imageUrl: 'https://img.test/k.png', shortDescription: '1.7L steel', ...o });
const receipt = (org: Partial<Receipt['organization']> = {}): Receipt => ({
  order: { id: 'o1', number: 'R-1', storeId: 's', createdAt: '2026-12-01T10:00:00Z', status: 'completed', currency: 'INR', subtotalMinor: 100000, discountMinor: 500, taxMinor: 9000, roundingMinor: 20, totalMinor: 100000, customerName: 'Asha', customerTaxId: 'C1', lines: [line()], payments: [{ id: 'p1', method: 'cash', amountMinor: 100000, changeMinor: 2000 }, { id: 'p2', method: 'manual_upi', amountMinor: -500, reference: 'UTR1', confirmedBy: 'cashier' }] },
  store: { name: 'Main', address: '1 Road', phone: '+91 111' },
  organization: { name: 'Acme', receiptHeader: 'Acme Stores', receiptFooter: 'Thank you', taxId: 'GST1', ...org }, printedAt: '2026-12-01T10:00:00Z',
});
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('golden parity with pre-template output (Simple, no template)', () => {
  it('receiptText', () => { expect(receiptText(receipt(), fmt, { demo: true })).toMatchSnapshot(); });
  it('ESC/POS 48 cols', () => { expect(hex(buildReceiptEscPos(receipt(), fmt, { widthCols: 48, demo: true, openDrawer: true }))).toMatchSnapshot(); });
  it('ESC/POS 32 cols', () => { expect(hex(buildReceiptEscPos(receipt(), fmt, { widthCols: 32 }))).toMatchSnapshot(); });
});

describe('templated text output', () => {
  const t = resolveTemplate({ version: 1, preset: 'detailed', texts: { warrantyNotes: 'Bring this receipt for service.', terms: 'No returns after 7 days.' } }, { header: 'Acme Stores', footer: 'Thank you' });
  it('Detailed adds contact, warranty notes, terms and signature lines; never image urls', () => {
    const out = receiptText(receipt(), fmt, { template: t });
    expect(out).toContain('+91 111');
    expect(out).toContain('Bring this receipt for service.');
    expect(out).toContain('No returns after 7 days.');
    expect(out).toContain('Customer signature');
    expect(out).toContain('Authorised signatory');
    expect(out).not.toContain('https://img.test');
  });
  it('ESC/POS Detailed output is printable ASCII/control bytes only, even with non-ASCII merchant text', () => {
    const tt = { ...t, texts: { ...t.texts, terms: 'शर्तें ₹ apply' } };
    const bytes = buildReceiptEscPos(receipt(), fmt, { template: tt });
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('Authorised signatory');
    expect(text).toContain('apply');
    expect([...bytes].every((b) => b < 0x80)).toBe(true);
  });
  it('shows merchant header text literally (no markup interpretation)', () => {
    expect(receiptText(receipt({ receiptHeader: '<script>x</script>' }), fmt)).toContain('<script>x</script>');
  });
  it('Simple preset with default template equals no-template output', () => {
    expect(receiptText(receipt(), fmt, { template: resolveTemplate(null, { header: 'Acme Stores', footer: 'Thank you' }) })).toBe(receiptText(receipt(), fmt));
    expect(presetDefaults('simple').preset).toBe('simple');
  });
});

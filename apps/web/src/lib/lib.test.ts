import { describe, expect, it } from 'vitest';
import { StorefrontApiError } from './api';
import { describeError } from './errors';
import { exactMatch, fuzzySearch, uniqueNameMatch } from './fuzzy';
import { formatMoney, minorDigits, parseMajor, roundCash } from './money';
import { buildDrawerKickEscPos, buildReceiptEscPos } from './escpos';
import type { Receipt } from '../api';

describe('money', () => {
  it('formats using org currency and locale', () => {
    expect(formatMoney(123456, 'INR', 'en-IN')).toContain('1,234.56');
    expect(formatMoney(500, 'JPY', 'en')).toContain('500');
    expect(minorDigits('JPY')).toBe(0);
    expect(minorDigits('KWD')).toBe(3);
  });
  it('parses user major-unit input strictly', () => {
    expect(parseMajor('12.5', 'USD')).toBe(1250);
    expect(parseMajor('1,200', 'USD')).toBe(120000);
    expect(parseMajor('12.345', 'USD')).toBeNull();
    expect(parseMajor('abc', 'USD')).toBeNull();
    expect(parseMajor('500', 'JPY')).toBe(500);
  });
  it('rounds cash to the configured step', () => {
    expect(roundCash(1003, 5)).toBe(1005);
    expect(roundCash(1002, 5)).toBe(1000);
    expect(roundCash(1002)).toBe(1002);
  });
});

describe('fuzzy search', () => {
  const items = [
    { id: '1', name: 'Wireless earbuds', sku: 'EAR-001', barcode: '8901' },
    { id: '2', name: 'Ceramic mug', sku: 'MUG-007', barcode: '8902' },
    { id: '3', name: 'Mug warmer', sku: 'MWM-001', barcode: '8903' },
  ];
  it('ranks prefix and exact matches first', () => {
    expect(fuzzySearch(items, 'mug')[0]?.id).toBe('3');
    expect(fuzzySearch(items, 'ear-001')[0]?.id).toBe('1');
  });
  it('tolerates skipped letters and returns nothing for gibberish', () => {
    expect(fuzzySearch(items, 'wrlss')[0]?.id).toBe('1');
    expect(fuzzySearch(items, 'zzzz')).toHaveLength(0);
  });
  it('exactMatch matches barcode or SKU only', () => {
    expect(exactMatch(items, '8902')?.id).toBe('2');
    expect(exactMatch(items, 'mug-007')?.id).toBe('2');
    expect(exactMatch(items, 'mug')).toBeUndefined();
    expect(exactMatch([{name:'One',barcode:'0036000291452'},{name:'Two',sku:'036000291452'}],'036000291452')).toBeUndefined();
    expect(exactMatch([{name:'One',barcodeAliases:['0036000291452']}],'036000291452')?.name).toBe('One');
  });
});

describe('describeError', () => {
  const e = (status: number, code = 'X', details: unknown = null) => describeError(new StorefrontApiError(code, 'msg', status, details));
  it('maps the statuses the app must degrade gracefully on', () => {
    expect(e(0).kind).toBe('offline');
    expect(e(401).kind).toBe('auth');
    expect(e(403).kind).toBe('forbidden');
    expect(e(409, 'STOCK_CONFLICT').title).toBe('Stock changed');
    expect(e(409, 'SESSION_CLOSED').title).toBe('Register session closed');
    expect(e(422).kind).toBe('validation');
    expect(e(429).retryable).toBe(true);
    expect(e(503).kind).toBe('unavailable');
    expect(e(501).kind).toBe('unavailable');
  });
  it('explains missing media storage instead of a generic outage', () => {
    const f = describeError(new StorefrontApiError('STORAGE_UNAVAILABLE', 'Media storage has not been configured.', 503));
    expect(f.title).toBe("Photo storage isn't available");
    expect(f.message).toContain('photo uploads');
    expect(f.retryable).toBe(false);
  });
  it('names plan limits clearly and points to Settings → Plan', () => {
    const f = e(403, 'FORBIDDEN');
    expect(f.title).toBe('Not permitted');
    const limit = describeError(new StorefrontApiError('FORBIDDEN', 'Register limit reached for this plan.', 403));
    expect(limit.title).toBe('Plan limit reached');
    expect(limit.message).toContain('Settings → Plan');
  });
  it('extracts field errors without leaking internals', () => {
    expect(e(422, 'V', [{ path: ['tender', 'amountMinor'], message: 'bad' }]).fieldErrors).toEqual({ 'tender.amountMinor': 'bad' });
    expect(describeError(new Error('boom stack')).message).not.toContain('boom');
  });
});

describe('ESC/POS encoder', () => {
  const sample: Receipt = {
    order: {
      id: 'o1', number: 'FY2627-MAIN-000001', storeId: 's1', createdAt: '2026-12-01T10:00:00Z',
      status: 'completed', currency: 'INR', subtotalMinor: 10000, discountMinor: 0, taxMinor: 1800,
      roundingMinor: 0, totalMinor: 11800,
      lines: [{ id: 'l1', variantId: 'v1', name: 'Desk Lamp', sku: 'LMP-1', quantity: 1, unitPriceMinor: 10000, discountMinor: 0, taxMinor: 1800, totalMinor: 11800 }],
      payments: [
        { id: 'p1', method: 'manual_upi', amountMinor: 5000, reference: 'UTR999' },
        { id: 'p2', method: 'cash', amountMinor: 6800, changeMinor: 200 },
      ],
    },
    store: { name: 'Main Store', address: '123 MG Road' },
    organization: { name: 'Acme Retail', receiptHeader: 'ACME POS', receiptFooter: 'Thank you!', taxId: '29ABCDE1234F1Z5' },
    printedAt: '2026-12-01T10:00:00Z',
  };

  it('encodes receipt lines, tax ID, references, cut and optional drawer kick', () => {
    const bytes = buildReceiptEscPos(sample, (m) => `Rs.${(m / 100).toFixed(2)}`, { widthCols: 48, openDrawer: true });
    const text = new TextDecoder('ascii').decode(bytes);
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    expect(text).toContain('ACME POS');
    expect(text).toContain('FY2627-MAIN-000001');
    expect(text).toContain('29ABCDE1234F1Z5');
    expect(text).toContain('Ref: UTR999');
    expect(text).toContain('TOTAL');
    // Ends with ESC p 0 25 250 drawer kick
    expect(Array.from(bytes.slice(-5))).toEqual([0x1b, 0x70, 0, 25, 250]);
  });

  it('uses the ESC/POS GS ! height bit instead of accidentally doubling width', () => {
    const bytes = Array.from(buildReceiptEscPos(sample, (m) => String(m), {widthCols:48}));
    const commands: number[] = [];
    for (let i=0;i<bytes.length-2;i++){
      if (bytes[i] === 0x1d && bytes[i+1] === 0x21) commands.push(bytes[i+2]!);
    }
    expect(commands).toContain(0x10); // double height, normal width
    expect(commands).not.toContain(0x01); // incorrect double width
  });

  it('emits standalone cash drawer kick pulse', () => {
    expect(Array.from(buildDrawerKickEscPos())).toEqual([0x1b, 0x40, 0x1b, 0x70, 0, 25, 250]);
  });
});

describe('manual register name matching',()=>{
 const items=[{name:'Wireless earbuds',sku:'EAR-001'},{name:'Ceramic mug',sku:'MUG-007'},{name:'Travel mug',sku:'MUG-008'}];
 it('supports a unique literal name result but never a fuzzy or code-shaped guess',()=>{
  expect(uniqueNameMatch(items,'earbuds')).toBe(items[0]);
  expect(uniqueNameMatch(items,'EARBUDS')).toBe(items[0]);
  expect(uniqueNameMatch(items,'mug')).toBeUndefined();
  expect(uniqueNameMatch(items,'erbuds')).toBeUndefined();
  expect(uniqueNameMatch(items,'EAR-001')).toBeUndefined();
  expect(uniqueNameMatch(items,'12345')).toBeUndefined();
 });
});

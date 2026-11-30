import { describe, expect, it } from 'vitest';
import { StorefrontApiError } from './api';
import { describeError } from './errors';
import { exactMatch, fuzzySearch } from './fuzzy';
import { formatMoney, minorDigits, parseMajor, roundCash } from './money';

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

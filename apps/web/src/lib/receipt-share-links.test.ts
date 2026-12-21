import { describe, expect, it } from 'vitest';
import { normalizePhone, receiptMessage, smsUrl, whatsappUrl } from './receipt-share-links';

describe('normalizePhone', () => {
  it('accepts international numbers with common separators', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('919876543210');
    expect(normalizePhone('+1 (555) 010-9999')).toBe('15550109999');
    expect(normalizePhone('0091 98765 43210')).toBe('919876543210');
  });
  it('never guesses a country code for national-format numbers', () => {
    expect(normalizePhone('98765 43210')).toBeNull();
    expect(normalizePhone('09876543210')).toBeNull();
  });
  it('rejects junk, misplaced plus signs and out-of-range lengths', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('91+9876543210')).toBeNull();
    expect(normalizePhone('+12345')).toBeNull();
    expect(normalizePhone('+1234567890123456')).toBeNull();
    expect(normalizePhone('+0123456789')).toBeNull();
  });
});

describe('receipt links', () => {
  const message = receiptMessage({ merchant: 'Chai & Co', number: 'A-12', link: 'https://x.test/shared-receipt#abc' });
  it('builds a readable message and flags gift receipts', () => {
    expect(message).toBe('Your receipt from Chai & Co (A-12): https://x.test/shared-receipt#abc');
    expect(receiptMessage({ number: 'A-12', link: 'l', gift: true })).toBe('Your gift receipt (A-12): l');
  });
  it('encodes the message so the fragment token survives', () => {
    const wa = whatsappUrl('919876543210', message);
    expect(wa.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    expect(decodeURIComponent(wa.split('text=')[1]!)).toBe(message);
    expect(smsUrl('919876543210', message).startsWith('sms:+919876543210?&body=')).toBe(true);
  });
});

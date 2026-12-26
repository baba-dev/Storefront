import { beforeEach, describe, expect, it } from 'vitest';
import { clearPending, fingerprint, forgetKey, keyFor, markPending, readPending, recallPlaced, rememberPlaced } from './checkout-storage';

const body = (over: Record<string, unknown> = {}) => ({
  items: [{ variantId: 'v1', quantity: 2 }], fulfilment: 'delivery' as const, paymentPreference: 'upi' as const,
  customer: { name: 'Asha Rao', phone: '+91 98765 43210' }, address: { line1: '12 MG Road', city: 'Pune', pincode: '411001' }, ...over,
});

beforeEach(() => sessionStorage.clear());

describe('keyFor', () => {
  it('returns the same key for the same request, including after a reload (new read of storage)', () => {
    const a = keyFor(body());
    expect(keyFor(body())).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('rotates when anything in the request changes', () => {
    const a = keyFor(body());
    expect(keyFor(body({ items: [{ variantId: 'v1', quantity: 3 }] }))).not.toBe(a);
  });
  it('rotates after forgetKey (success)', () => {
    const a = keyFor(body());
    forgetKey();
    expect(keyFor(body())).not.toBe(a);
  });
  it('never persists the shopper details', () => {
    keyFor(body());
    markPending({ key: 'k', fp: fingerprint(JSON.stringify(body())) });
    rememberPlaced({ code: 'SO-1', statusToken: 'secret-token', totalMinor: 1, deliveryFeeMinor: 0, paymentPreference: 'upi', upiUri: 'upi://pay?pa=a@b' });
    const stored = JSON.stringify({ ...sessionStorage });
    for (const pii of ['Asha', '98765', 'MG Road', 'Pune', '411001']) expect(stored).not.toContain(pii);
    expect(stored).not.toContain('secret-token');
  });
});

describe('fingerprint', () => {
  it('is stable and sensitive to changes', () => {
    expect(fingerprint('abc')).toBe(fingerprint('abc'));
    expect(fingerprint('abc')).not.toBe(fingerprint('abd'));
  });
});

describe('pending marker', () => {
  it('round trips key, fingerprint and time, and can be cleared', () => {
    markPending({ key: 'k1', fp: 'f1' });
    const p = readPending();
    expect(p).toMatchObject({ key: 'k1', fp: 'f1' });
    expect(typeof p?.at).toBe('number');
    clearPending();
    expect(readPending()).toBeNull();
  });
  it('ignores a corrupt marker', () => {
    sessionStorage.setItem('shop-checkout-pending-v1', '{"key":5}');
    expect(readPending()).toBeNull();
  });
});

describe('placed info', () => {
  it('recalls what was remembered and nothing for another code', () => {
    rememberPlaced({ code: 'SO-1', statusToken: 't', totalMinor: 500, deliveryFeeMinor: 40, paymentPreference: 'cod', upiUri: null });
    expect(recallPlaced('SO-1')).toEqual({ upiUri: null, paymentPreference: 'cod', totalMinor: 500, deliveryFeeMinor: 40 });
    expect(recallPlaced('SO-2')).toBeNull();
  });
});

describe('clearing on behalf of one attempt', () => {
  it('leaves another attempt\'s marker and key alone', () => {
    markPending({ key: 'B', fp: 'fb' });
    clearPending('A');
    expect(readPending()?.key).toBe('B');
    clearPending('B');
    expect(readPending()).toBeNull();
  });
  it('only forgets the stored key when it is the one being resolved', () => {
    const b = keyFor(body());
    forgetKey('someone-else');
    expect(keyFor(body())).toBe(b);
    forgetKey(b);
    expect(keyFor(body())).not.toBe(b);
  });
});

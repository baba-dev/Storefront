import { describe, expect, it } from 'vitest';
import { shopOrderRequestSchema, shopSettingsInputSchema, shopVariantSchema } from './shop';

const base = {
  idempotencyKey: '3f1c1d2e-5b7a-4c3e-9a1b-0d2e4f6a8b10',
  items: [{ variantId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', quantity: 2 }],
  fulfilment: 'pickup',
  paymentPreference: 'upi',
  customer: { name: 'Asha', phone: '+91 98765 43210' },
};
const address = { line1: '12 MG Road', city: 'Pune', pincode: '411001' };

describe('shopOrderRequestSchema', () => {
  it('rejects delivery without an address', () => {
    expect(shopOrderRequestSchema.safeParse({ ...base, fulfilment: 'delivery' }).success).toBe(false);
  });
  it('accepts delivery with an address', () => {
    expect(shopOrderRequestSchema.safeParse({ ...base, fulfilment: 'delivery', address }).success).toBe(true);
  });
  it('accepts pickup without an address', () => {
    expect(shopOrderRequestSchema.safeParse(base).success).toBe(true);
  });
  it('rejects quantity 0 and 21', () => {
    for (const quantity of [0, 21]) {
      expect(shopOrderRequestSchema.safeParse({ ...base, items: [{ ...base.items[0], quantity }] }).success).toBe(false);
    }
  });
  it('rejects a bad phone', () => {
    expect(shopOrderRequestSchema.safeParse({ ...base, customer: { name: 'Asha', phone: 'abc' } }).success).toBe(false);
  });
  it('strips client-supplied price fields', () => {
    const r = shopOrderRequestSchema.parse({
      ...base, totalMinor: 1, items: [{ ...base.items[0], priceMinor: 1 }],
    });
    expect(JSON.stringify(r)).not.toContain('priceMinor');
    expect('totalMinor' in r).toBe(false);
  });
  it('rejects empty and oversized item lists', () => {
    expect(shopOrderRequestSchema.safeParse({ ...base, items: [] }).success).toBe(false);
    const many = Array.from({ length: 31 }, () => base.items[0]);
    expect(shopOrderRequestSchema.safeParse({ ...base, items: many }).success).toBe(false);
  });
  it('allows the honeypot field to be present', () => {
    expect(shopOrderRequestSchema.parse({ ...base, website: '' }).website).toBe('');
  });
});

describe('shopVariantSchema', () => {
  const variant = { id: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', name: 'Red', priceMinor: 2500, taxMode: 'exclusive', taxRateBps: 1800, stock: 'in_stock', sellable: true };
  it('carries the tax mode and rate the cart needs to estimate a total', () => {
    expect(shopVariantSchema.parse(variant)).toMatchObject({ taxMode: 'exclusive', taxRateBps: 1800 });
  });
  it('rejects an unknown tax mode or an out-of-range rate', () => {
    expect(shopVariantSchema.safeParse({ ...variant, taxMode: 'none' }).success).toBe(false);
    expect(shopVariantSchema.safeParse({ ...variant, taxRateBps: 10001 }).success).toBe(false);
    expect(shopVariantSchema.safeParse({ ...variant, taxMode: undefined }).success).toBe(false);
  });
});

describe('shopSettingsInputSchema hero text', () => {
  const settings = {
    enabled: true, storeId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d', deliveryFeeMinor: 0, freeDeliveryOverMinor: null, pickupEnabled: true, codEnabled: true,
    upiId: null, upiPayee: null, contactText: '', policyText: '', lowStockThreshold: 3,
  };
  it('is blank when left out', () => {
    expect(shopSettingsInputSchema.parse(settings)).toMatchObject({ heroTitle: '', heroTagline: '' });
  });
  it('allows a headline of 80 characters and a tagline of 160, and no more', () => {
    expect(shopSettingsInputSchema.safeParse({ ...settings, heroTitle: 'a'.repeat(80), heroTagline: 'b'.repeat(160) }).success).toBe(true);
    expect(shopSettingsInputSchema.safeParse({ ...settings, heroTitle: 'a'.repeat(81) }).success).toBe(false);
    expect(shopSettingsInputSchema.safeParse({ ...settings, heroTagline: 'b'.repeat(161) }).success).toBe(false);
  });
});

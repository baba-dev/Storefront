import { describe, expect, it } from 'vitest';
import { shopOrderRequestSchema } from '@storefront/contracts';
import { buildOrderRequest, emptyForm, paymentOptions, validateCheckout, type CheckoutForm } from './checkout-model';

const KEY = '3f2b8c1e-5d4a-4b7e-9c61-2a0e8d7f6b55';
const V1 = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
const V2 = '1c0f6a64-6f1e-4b8e-8f5b-0d7f0a5b0c11';
const inr = { currency: 'INR', pickupEnabled: true, codEnabled: true, upiEnabled: true };
const form = (over: Partial<CheckoutForm> = {}): CheckoutForm => ({
  ...emptyForm(), name: 'Asha Rao', phone: '+91 98765 43210', fulfilment: 'delivery', payment: 'upi',
  line1: '12 MG Road', city: 'Pune', pincode: '411001', ...over,
});

describe('validateCheckout', () => {
  it('accepts a complete delivery form', () => expect(validateCheckout(form(), inr)).toEqual({}));
  it('requires a name', () => expect(validateCheckout(form({ name: '  ' }), inr).name).toBeTruthy());
  it.each(['12345', 'abc1234567', '+91-98765-43210', '1234567890123456'])('rejects phone %s', (phone) => {
    expect(validateCheckout(form({ phone }), inr).phone).toBeTruthy();
  });
  it.each(['9876543210', '+91 98765 43210', '+919876543210'])('accepts phone %s', (phone) => {
    expect(validateCheckout(form({ phone }), inr).phone).toBeUndefined();
  });
  it('validates an optional email only when given', () => {
    expect(validateCheckout(form({ email: '' }), inr).email).toBeUndefined();
    expect(validateCheckout(form({ email: 'nope' }), inr).email).toBeTruthy();
    expect(validateCheckout(form({ email: 'a@b.co' }), inr).email).toBeUndefined();
  });
  it('needs a 6 digit pincode for INR shops', () => {
    expect(validateCheckout(form({ pincode: '4110' }), inr).pincode).toBeTruthy();
    expect(validateCheckout(form({ pincode: '41100a' }), inr).pincode).toBeTruthy();
    expect(validateCheckout(form({ pincode: '411001' }), inr).pincode).toBeUndefined();
  });
  it('stays neutral about the postal code outside INR', () => {
    const usd = { ...inr, currency: 'USD' };
    expect(validateCheckout(form({ pincode: 'SW1A 1AA' }), usd).pincode).toBeUndefined();
    expect(validateCheckout(form({ pincode: '' }), usd).pincode).toBeTruthy();
  });
  it('requires address line 1 and city for delivery, and nothing for pickup', () => {
    const errors = validateCheckout(form({ line1: '', city: '', pincode: '' }), inr);
    expect(errors.line1).toBeTruthy(); expect(errors.city).toBeTruthy(); expect(errors.pincode).toBeTruthy();
    expect(validateCheckout(form({ fulfilment: 'pickup', payment: 'cod', line1: '', city: '', pincode: '' }), inr)).toEqual({});
  });
  it('rejects pay-at-pickup with delivery, and pickup when disabled', () => {
    expect(validateCheckout(form({ payment: 'pickup' }), inr).payment).toBeTruthy();
    expect(validateCheckout(form({ fulfilment: 'pickup', payment: 'pickup' }), inr).payment).toBeUndefined();
    expect(validateCheckout(form({ fulfilment: 'pickup', payment: 'upi' }), { ...inr, pickupEnabled: false }).fulfilment).toBeTruthy();
  });
  it('rejects a payment option the shop has not enabled', () => {
    expect(validateCheckout(form({ payment: 'cod' }), { ...inr, codEnabled: false }).payment).toBeTruthy();
    expect(validateCheckout(form({ payment: 'upi' }), { ...inr, upiEnabled: false }).payment).toBeTruthy();
  });
});

describe('paymentOptions', () => {
  it('lists only what the config enables, with pickup payment only for pickup', () => {
    expect(paymentOptions(inr, 'delivery')).toEqual(['upi', 'cod']);
    expect(paymentOptions(inr, 'pickup')).toEqual(['upi', 'cod', 'pickup']);
    expect(paymentOptions({ ...inr, upiEnabled: false, codEnabled: false }, 'delivery')).toEqual([]);
    expect(paymentOptions({ ...inr, pickupEnabled: false }, 'pickup')).toEqual(['upi', 'cod']);
  });
});

describe('buildOrderRequest', () => {
  const lines = [{ variantId: V1, quantity: 2, productId: 'p' }, { variantId: V2, quantity: 1 }];
  it('produces a request the contract accepts, with only variant ids and quantities per line', () => {
    const req = buildOrderRequest(form({ email: ' a@b.co ', line2: 'Flat 4' }), lines, KEY);
    expect(shopOrderRequestSchema.safeParse(req).success).toBe(true);
    expect(req.items).toEqual([{ variantId: V1, quantity: 2 }, { variantId: V2, quantity: 1 }]);
    expect(req.idempotencyKey).toBe(KEY);
    expect(req.customer).toEqual({ name: 'Asha Rao', phone: '+91 98765 43210', email: 'a@b.co' });
    expect(req.address).toEqual({ line1: '12 MG Road', line2: 'Flat 4', city: 'Pune', pincode: '411001' });
  });
  it('never carries price, tax, fee or total fields anywhere', () => {
    const json = JSON.stringify(buildOrderRequest(form(), lines, KEY));
    expect(json).not.toMatch(/price|total|fee|tax|amount|subtotal/i);
  });
  it('omits the address for pickup and empty optional fields', () => {
    const req = buildOrderRequest(form({ fulfilment: 'pickup', payment: 'pickup', email: '', line2: '', state: '' }), lines, KEY);
    expect(req.address).toBeUndefined();
    expect(req.customer.email).toBeUndefined();
    expect(shopOrderRequestSchema.safeParse(req).success).toBe(true);
  });
  it('passes the honeypot value through so the server can discard bots', () => {
    expect(buildOrderRequest(form({ website: 'spam' }), lines, KEY).website).toBe('spam');
    expect(buildOrderRequest(form(), lines, KEY)).not.toHaveProperty('website');
  });
});

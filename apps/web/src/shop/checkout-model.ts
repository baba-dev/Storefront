import type { ShopFulfilment, ShopOrderRequest, ShopPaymentPreference } from '@storefront/contracts';
import type { CartLine } from './cart';

export type CheckoutForm = {
  name: string; phone: string; email: string;
  fulfilment: ShopFulfilment; payment: ShopPaymentPreference | '';
  line1: string; line2: string; city: string; state: string; pincode: string;
  /** Honeypot. Real shoppers never see or fill it. */
  website: string;
};

export const emptyForm = (): CheckoutForm => ({
  name: '', phone: '', email: '', fulfilment: 'delivery', payment: '', line1: '', line2: '', city: '', state: '', pincode: '', website: '',
});

/** The slice of the shop config that decides which choices exist. */
export type CheckoutOptions = { currency: string; pickupEnabled: boolean; codEnabled: boolean; upiEnabled: boolean };

/** Payment choices a shopper may pick: only what the shop enabled, and pay-at-pickup only with pickup. */
export function paymentOptions(options: Omit<CheckoutOptions, 'currency'> & { currency?: string }, fulfilment: ShopFulfilment): ShopPaymentPreference[] {
  const list: ShopPaymentPreference[] = [];
  if (options.upiEnabled) list.push('upi');
  if (options.codEnabled) list.push('cod');
  if (fulfilment === 'pickup' && options.pickupEnabled) list.push('pickup');
  return list;
}

// Same rules as the order contract, so a form that validates here is accepted by the server's schema.
const PHONE = /^\+?[0-9 ]{7,15}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PIN_INR = /^[0-9]{6}$/;

export function validateCheckout(form: CheckoutForm, options?: CheckoutOptions): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = 'Enter your name.';
  else if (form.name.trim().length > 80) errors.name = 'Use 80 characters or fewer.';
  if (!PHONE.test(form.phone.trim())) errors.phone = 'Enter a phone number with 7 to 15 digits. Spaces and a leading + are fine.';
  const email = form.email.trim();
  if (email && (email.length > 120 || !EMAIL.test(email))) errors.email = 'Enter a valid email address, or leave it empty.';

  if (options && form.fulfilment === 'pickup' && !options.pickupEnabled) errors.fulfilment = 'Store pickup is not available.';

  if (form.fulfilment === 'delivery') {
    if (!form.line1.trim()) errors.line1 = 'Enter your street address.';
    else if (form.line1.trim().length > 120) errors.line1 = 'Use 120 characters or fewer.';
    if (form.line2.trim().length > 120) errors.line2 = 'Use 120 characters or fewer.';
    if (!form.city.trim()) errors.city = 'Enter your city or town.';
    const pin = form.pincode.trim();
    if (!pin) errors.pincode = options?.currency === 'INR' ? 'Enter your pincode.' : 'Enter your postal code.';
    else if (options?.currency === 'INR' ? !PIN_INR.test(pin) : pin.length > 12) {
      errors.pincode = options?.currency === 'INR' ? 'Enter a 6 digit pincode.' : 'Use 12 characters or fewer.';
    }
  }

  if (!form.payment) errors.payment = 'Choose how you will pay.';
  else if (form.payment === 'pickup' && form.fulfilment !== 'pickup') errors.payment = 'Pay at pickup needs store pickup.';
  else if (options && !paymentOptions(options, form.fulfilment).includes(form.payment)) errors.payment = 'This payment option is not available.';
  return errors;
}

/**
 * Builds the request body. Each line is only a variant id and a quantity: the server alone prices the order,
 * so no price, tax, fee or total is ever sent (and none could be trusted if it were).
 */
export function buildOrderRequest(form: CheckoutForm, lines: CartLine[], key: string): ShopOrderRequest {
  const email = form.email.trim();
  const delivery = form.fulfilment === 'delivery';
  const optional = (v: string) => v.trim() || undefined;
  const request: ShopOrderRequest = {
    idempotencyKey: key,
    items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
    fulfilment: form.fulfilment,
    paymentPreference: form.payment as ShopPaymentPreference,
    customer: { name: form.name.trim(), phone: form.phone.trim(), ...(email ? { email } : {}) },
  };
  if (delivery) {
    const line2 = optional(form.line2), state = optional(form.state);
    request.address = { line1: form.line1.trim(), ...(line2 ? { line2 } : {}), city: form.city.trim(), ...(state ? { state } : {}), pincode: form.pincode.trim() };
  }
  if (form.website) request.website = form.website;
  return request;
}

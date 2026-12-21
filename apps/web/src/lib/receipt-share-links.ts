/**
 * Builds WhatsApp / SMS hand-off links for a private receipt link.
 *
 * These open the cashier's own messaging app with the message prefilled; the
 * phone number and message go to that app, never to our API. Delivery is not
 * confirmed by the platform, so the UI must not claim the customer received it.
 */

/** E.164 allows 8-15 digits in practice (country code included, no leading zeros). */
const MIN_DIGITS = 8;
const MAX_DIGITS = 15;

/**
 * Normalises a typed phone number to digits with a country code, or null.
 * Accepts "+91 98765 43210", "0091 98765 43210" and "(555) 010-9999" style
 * separators. A number without an explicit "+" or "00" prefix is accepted
 * only if it already looks international; we never guess a country code.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/[^\d\s()+.\-]/.test(trimmed)) return null;
  if (trimmed.indexOf('+') > 0 || trimmed.split('+').length > 2) return null;
  let digits = trimmed.replace(/\D/g, '');
  const hadPlus = trimmed.startsWith('+');
  if (!hadPlus && digits.startsWith('00')) digits = digits.slice(2);
  else if (!hadPlus && digits.startsWith('0')) return null; // national format: country code unknown
  if (!hadPlus && !trimmed.startsWith('00') && digits.length <= 10) return null; // likely national number
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null;
  if (digits.startsWith('0')) return null;
  return digits;
}

export function receiptMessage(opts: { merchant?: string; number: string; link: string; gift?: boolean }): string {
  const who = opts.merchant ? ` from ${opts.merchant}` : '';
  const kind = opts.gift ? 'gift receipt' : 'receipt';
  return `Your ${kind}${who} (${opts.number}): ${opts.link}`;
}

export function whatsappUrl(phoneDigits: string, message: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`;
}

export function smsUrl(phoneDigits: string, message: string): string {
  // "?&body=" is understood by both iOS and Android messaging apps.
  return `sms:+${phoneDigits}?&body=${encodeURIComponent(message)}`;
}

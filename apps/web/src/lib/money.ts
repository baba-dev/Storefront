const cache = new Map<string, Intl.NumberFormat>();
function formatter(currency: string, locale: string): Intl.NumberFormat {
  const key = `${locale}|${currency}`;
  let f = cache.get(key);
  if (!f) { f = new Intl.NumberFormat(locale, { style: 'currency', currency }); cache.set(key, f); }
  return f;
}
/** Number of minor-unit digits for a currency (JPY 0, INR/USD 2, KWD 3). */
export function minorDigits(currency: string, locale = 'en'): number {
  return formatter(currency, locale).resolvedOptions().maximumFractionDigits ?? 2;
}
/** Format integer minor units using the organization's currency and locale. */
export function formatMoney(minor: number, currency: string, locale = 'en'): string {
  const digits = minorDigits(currency, locale);
  return formatter(currency, locale).format(minor / 10 ** digits);
}
/** Parse a user-typed major-unit amount ("12.50") into minor units, or null when invalid. */
export function parseMajor(input: string, currency: string, locale = 'en'): number | null {
  const digits = minorDigits(currency, locale);
  const clean = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const [whole = '0', frac = ''] = clean.split('.');
  if (frac.length > digits) return null;
  const minor = Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || 0);
  return Number.isSafeInteger(minor) ? minor : null;
}
/** Round a cash amount to the configured denomination (e.g. 5 for nickel rounding). 0/undefined = none. */
export function roundCash(minor: number, step?: number): number {
  if (!step || step <= 1) return minor;
  return Math.round(minor / step) * step;
}
/** Keypad digit string -> minor units. */
export const digitsToMinor = (digits: string): number => (digits ? Number(digits) : 0);

import type { ShopOrderPlaced, ShopOrderRequest } from '@storefront/contracts';
import { modeKey } from './shop-mode';

const KEY_STORE_BASE = 'shop-checkout-key-v1';
const ORDER_BASE = 'shop-order-v1:';
const PENDING_BASE = 'shop-checkout-pending-v1';
const KEY_STORE = () => modeKey(KEY_STORE_BASE);
const ORDER_PREFIX = () => modeKey(ORDER_BASE);
const PENDING = () => modeKey(PENDING_BASE);

/** Cheap non-cryptographic fingerprint. Only used to notice "same request again", and it keeps shopper details out of storage. */
export function fingerprint(text: string): string {
  let h1 = 0x811c9dc5, h2 = 5381;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = (Math.imul(h2, 33) ^ c) >>> 0;
  }
  return h1.toString(36) + h2.toString(36) + text.length.toString(36);
}

const uuid = () => (typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16)));

type Stored = { fp: string; key: string };
const read = (): Stored | null => {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(KEY_STORE()) ?? 'null') as Partial<Stored> | null;
    return parsed && typeof parsed.fp === 'string' && typeof parsed.key === 'string' ? { fp: parsed.fp, key: parsed.key } : null;
  } catch { return null; }
};

/**
 * One idempotency key per distinct request. The key is kept in sessionStorage so a retry after a dropped connection or a reload
 * sends the same key (and the server returns the original order). Any change to the request, such as the cart or the address,
 * gets a fresh key, because the server rejects a key reused with a different body.
 */
export function keyFor(request: Omit<ShopOrderRequest, 'idempotencyKey'>): string {
  const fp = fingerprint(JSON.stringify(request));
  const stored = read();
  if (stored?.fp === fp) return stored.key;
  const key = uuid();
  try { sessionStorage.setItem(KEY_STORE(), JSON.stringify({ fp, key })); } catch { /* the key then lasts only for this attempt */ }
  return key;
}
/** Forgets the stored key; with `onlyKey`, only when it is that attempt's key (a late answer must not erase a newer attempt's). */
export function forgetKey(onlyKey?: string) {
  try {
    if (onlyKey !== undefined && read()?.key !== onlyKey) return;
    sessionStorage.removeItem(KEY_STORE());
  } catch { /* nothing stored */ }
}

export type PlacedInfo = Pick<ShopOrderPlaced, 'upiUri' | 'paymentPreference' | 'totalMinor' | 'deliveryFeeMinor'>;
/** The status endpoint does not return the payment link, so the placement answer is kept for this order code in this tab. */
export function rememberPlaced(placed: ShopOrderPlaced) {
  const info: PlacedInfo = { upiUri: placed.upiUri, paymentPreference: placed.paymentPreference, totalMinor: placed.totalMinor, deliveryFeeMinor: placed.deliveryFeeMinor };
  try { sessionStorage.setItem(ORDER_PREFIX() + placed.code, JSON.stringify(info)); } catch { /* the order page falls back to instructions */ }
}
export function recallPlaced(code: string): PlacedInfo | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(ORDER_PREFIX() + code) ?? 'null') as Partial<PlacedInfo> | null;
    if (!raw || typeof raw !== 'object') return null;
    return {
      upiUri: typeof raw.upiUri === 'string' ? raw.upiUri : null,
      paymentPreference: raw.paymentPreference === 'upi' || raw.paymentPreference === 'cod' || raw.paymentPreference === 'pickup' ? raw.paymentPreference : 'upi',
      totalMinor: typeof raw.totalMinor === 'number' ? raw.totalMinor : 0,
      deliveryFeeMinor: typeof raw.deliveryFeeMinor === 'number' ? raw.deliveryFeeMinor : 0,
    };
  } catch { return null; }
}

/** Non-PII record of an attempt whose outcome is unknown: the key it used, a fingerprint of its request, and when. */
export type Pending = { key: string; fp: string; at: number };
export function markPending(p: { key: string; fp: string }) {
  try { sessionStorage.setItem(PENDING(), JSON.stringify({ key: p.key, fp: p.fp, at: Date.now() } satisfies Pending)); } catch { /* the in-memory state still locks the form */ }
}
export function readPending(): Pending | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PENDING()) ?? 'null') as Partial<Pending> | null;
    return raw && typeof raw.key === 'string' && typeof raw.fp === 'string' && typeof raw.at === 'number' ? { key: raw.key, fp: raw.fp, at: raw.at } : null;
  } catch { return null; }
}
/** Clears the marker; with `onlyKey`, only when it belongs to that attempt. */
export function clearPending(onlyKey?: string) {
  try {
    if (onlyKey !== undefined && readPending()?.key !== onlyKey) return;
    sessionStorage.removeItem(PENDING());
  } catch { /* nothing stored */ }
}

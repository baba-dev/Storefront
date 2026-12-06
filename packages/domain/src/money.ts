/**
 * All monetary values use currency minor units (e.g. paise/cents).
 * Floats are forbidden at the sales ledger boundary.
 * Quantities are integer base units. `priceBasisQuantity` converts them to a
 * priced display unit (for example 750 grams at a 1000-gram price basis).
 */
export type CartLine = Readonly<{
  variantId: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
  taxRateBps?: number;
  taxMode?: 'exclusive' | 'inclusive';
  priceBasisQuantity?: number;
}>;

const assertMinor = (n: number, label: string): void => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(label + ' must be a nonnegative safe integer');
};

export function calculateLine(line: CartLine) {
  if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new RangeError('quantity must be a positive integer');
  assertMinor(line.unitPriceMinor, 'unitPriceMinor');
  const basis=line.priceBasisQuantity??1;
  if(!Number.isSafeInteger(basis)||basis<=0)throw new RangeError('priceBasisQuantity must be a positive integer');
  const subtotalBig=(BigInt(line.unitPriceMinor)*BigInt(line.quantity)+BigInt(basis)/2n)/BigInt(basis);
  if(subtotalBig>BigInt(Number.MAX_SAFE_INTEGER))throw new RangeError('subtotalMinor must be a nonnegative safe integer');
  const subtotalMinor = Number(subtotalBig);
  assertMinor(subtotalMinor, 'subtotalMinor');
  const discountMinor = line.discountMinor ?? 0;
  assertMinor(discountMinor, 'discountMinor');
  if (discountMinor > subtotalMinor) throw new RangeError('Discount cannot exceed subtotal');
  const taxRateBps = line.taxRateBps ?? 0;
  if (!Number.isSafeInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) throw new RangeError('invalid taxRateBps');
  const discountedMinor = subtotalMinor - discountMinor;
  const taxMode = line.taxMode ?? 'exclusive';
  if (taxMode !== 'exclusive' && taxMode !== 'inclusive') throw new RangeError('invalid tax mode');
  // Inclusive prices contain tax. Exclusive prices add it. All intermediate math is BigInt.
  const rate=BigInt(taxRateBps), gross=BigInt(discountedMinor);
  const base=taxMode==='inclusive' ? 10000n+rate : 10000n;
  const taxMinor = Number((gross*rate + base/2n) / base);
  assertMinor(taxMinor, 'taxMinor');
  const totalMinor = taxMode==='inclusive' ? discountedMinor : discountedMinor + taxMinor;
  assertMinor(totalMinor, 'totalMinor');
  return { subtotalMinor, discountMinor, taxMinor, totalMinor };
}

export function roundCashMinor(amountMinor: number, stepMinor: number): number {
  assertMinor(amountMinor, 'amountMinor');
  if (!Number.isSafeInteger(stepMinor) || stepMinor < 0) throw new RangeError('stepMinor must be a nonnegative safe integer');
  if (stepMinor <= 1) return amountMinor;
  const a = BigInt(amountMinor);
  const s = BigInt(stepMinor);
  const rounded = ((a + s / 2n) / s) * s;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('cash rounding overflow');
  return Number(rounded);
}

export function fiscalYearCode(epochSeconds: number, startMonth = 4, timeZone = 'UTC'): string {
  if (!Number.isFinite(epochSeconds) || epochSeconds < 0) throw new RangeError('epochSeconds must be nonnegative');
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) throw new RangeError('startMonth must be 1..12');
  let year: number;
  let month: number;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(new Date(epochSeconds * 1000));
    year = Number(parts.find((p) => p.type === 'year')?.value);
    month = Number(parts.find((p) => p.type === 'month')?.value);
  } catch {
    const d = new Date(epochSeconds * 1000);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
  }
  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    const d = new Date(epochSeconds * 1000);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
  }
  if (startMonth === 1) return `FY${year}`;
  const fyStart = month >= startMonth ? year : year - 1;
  return `FY${String(fyStart % 100).padStart(2, '0')}${String((fyStart + 1) % 100).padStart(2, '0')}`;
}

export function normalizeStoreCode(code: string | null | undefined, storeName?: string): string {
  const raw = (code?.trim() || storeName?.trim() || 'STR').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (raw || 'STR').slice(0, 6);
}

export function formatOrderNumber(fyCode: string, storeCode: string, seq: number): string {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new RangeError('seq must be a positive integer');
  return `${fyCode}-${normalizeStoreCode(storeCode)}-${String(seq).padStart(6, '0')}`;
}

export function calculateCart(lines: readonly CartLine[]) {
  const totals = lines.reduce((acc, line) => {
    const amount = calculateLine(line);
    for (const key of ['subtotalMinor', 'discountMinor', 'taxMinor', 'totalMinor'] as const) {
      acc[key] += amount[key];
      assertMinor(acc[key], key);
    }
    return acc;
  }, { subtotalMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 0 });
  return totals;
}

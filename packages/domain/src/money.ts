/**
 * All monetary values use currency minor units (e.g. paise/cents).
 * Floats are forbidden at the sales ledger boundary.
 * The first release supports whole-unit quantities; weighted goods
 * require a separately specified decimal-quantity contract.
 */
export type CartLine = Readonly<{
  variantId: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
  taxRateBps?: number;
  taxMode?: 'exclusive' | 'inclusive';
}>;

const assertMinor = (n: number, label: string): void => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(label + ' must be a nonnegative safe integer');
};

export function calculateLine(line: CartLine) {
  if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) throw new RangeError('quantity must be a positive integer');
  assertMinor(line.unitPriceMinor, 'unitPriceMinor');
  const subtotalMinor = line.unitPriceMinor * line.quantity;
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

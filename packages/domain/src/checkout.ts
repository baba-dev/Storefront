import { calculateLine, roundCashMinor } from './money';
import { requireStock } from './stock';

/** Authoritative records from the server-side catalog. Never accept these from the browser. */
export type SaleVariant = Readonly<{
  id: string; name: string; sku: string | null;
  priceMinor: number; costMinor?: number; taxRateBps: number; taxMode?: 'exclusive' | 'inclusive';
  available: number; trackStock: boolean; currency: string;
  priceBasisQuantity?:number;quantityScale?:number;quantityStep?:number;unit?:string;
}>;
export type RequestedSaleLine = Readonly<{
  variantId: string; quantity: number; discountMinor?: number;
}>;
export type TenderMethod = 'cash' | 'external_card' | 'manual_upi' | 'store_credit';
export type Tender = Readonly<{ method: TenderMethod; amountMinor: number; reference?: string }>;
export type QuoteOptions = Readonly<{ cashRoundingMinor?: number }>;

export function quoteSale(
  requests: readonly RequestedSaleLine[],
  catalog: ReadonlyMap<string, SaleVariant>,
  tenderInput: Tender | readonly Tender[],
  options?: QuoteOptions
) {
  if (requests.length === 0 || requests.length > 200) throw new RangeError('invalid cart size');
  const tenders = Array.isArray(tenderInput) ? tenderInput : [tenderInput];
  if (tenders.length === 0 || tenders.length > 5) throw new RangeError('invalid tender count');

  const seen = new Set<string>();
  const lines = requests.map((request) => {
    if (seen.has(request.variantId)) throw new RangeError('duplicate variant line');
    seen.add(request.variantId);
    const variant = catalog.get(request.variantId);
    if (!variant) throw new RangeError('unknown variant');
    if (request.quantity % (variant.quantityStep??1)!==0) throw new RangeError('INVALID_QUANTITY_STEP');
    if (variant.trackStock) requireStock(variant.available, request.quantity);
    const amounts = calculateLine({
      variantId: variant.id, quantity: request.quantity,
      unitPriceMinor: variant.priceMinor, discountMinor: request.discountMinor,
      taxRateBps: variant.taxRateBps, taxMode: variant.taxMode ?? 'exclusive',priceBasisQuantity:variant.priceBasisQuantity??1,
    });
    const costMinorSnapshot = variant.costMinor ?? 0;
    return {
      variantId: variant.id, nameSnapshot: variant.name, skuSnapshot: variant.sku,
      quantity: request.quantity, currency: variant.currency,
      quantityScale:variant.quantityScale??1,quantityStep:variant.quantityStep??1,priceBasisQuantity:variant.priceBasisQuantity??1,unitSnapshot:variant.unit??'pcs',
      unitPriceMinor: variant.priceMinor, costMinorSnapshot,
      taxMode: variant.taxMode ?? 'exclusive',
      taxableMinor: (variant.taxMode ?? 'exclusive') === 'inclusive'
        ? amounts.totalMinor - amounts.taxMinor : amounts.subtotalMinor - amounts.discountMinor,
      ...amounts,
    };
  });
  const currency = lines[0]!.currency;
  if (lines.some((line) => line.currency !== currency)) throw new RangeError('mixed currencies are not supported');
  const rawTotals = lines.reduce((acc, line) => {
    acc.subtotalMinor += line.subtotalMinor;
    acc.discountMinor += line.discountMinor;
    acc.taxMinor += line.taxMinor;
    acc.totalMinor += line.totalMinor;
    acc.costTotalMinor += Number((BigInt(line.costMinorSnapshot)*BigInt(line.quantity)+BigInt(line.priceBasisQuantity)/2n)/BigInt(line.priceBasisQuantity));
    if (Object.values(acc).some((n) => !Number.isSafeInteger(n))) throw new RangeError('money overflow');
    return acc;
  }, { subtotalMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 0, costTotalMinor: 0 });

  let cashEntries = 0;
  let cashSum = 0;
  let nonCashSum = 0;
  for (const t of tenders) {
    if (!Number.isSafeInteger(t.amountMinor) || t.amountMinor < 0) throw new RangeError('invalid tender amount');
    if (tenders.length > 1 && t.amountMinor <= 0) throw new RangeError('split tender amount must be positive');
    if (t.method === 'cash') {
      cashEntries += 1;
      if (cashEntries > 1) throw new RangeError('duplicate cash tender line');
      cashSum += t.amountMinor;
    } else {
      nonCashSum += t.amountMinor;
    }
    if (!Number.isSafeInteger(cashSum) || !Number.isSafeInteger(nonCashSum)) throw new RangeError('money overflow');
  }

  if (nonCashSum > rawTotals.totalMinor) throw new RangeError('NONCASH_TENDER_MISMATCH');
  if (cashEntries === 0 && nonCashSum !== rawTotals.totalMinor) throw new RangeError('NONCASH_TENDER_MISMATCH');

  const step = options?.cashRoundingMinor ?? 0;
  let roundingMinor = 0;
  let totalMinor = rawTotals.totalMinor;
  if (cashEntries > 0 && step > 1) {
    const remainingBeforeCash = rawTotals.totalMinor - nonCashSum;
    const roundedRemaining = roundCashMinor(remainingBeforeCash, step);
    roundingMinor = roundedRemaining - remainingBeforeCash;
    totalMinor = rawTotals.totalMinor + roundingMinor;
    if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new RangeError('money overflow');
  }

  const cashDue = totalMinor - nonCashSum;
  if (cashEntries > 0 && cashSum < cashDue) throw new RangeError('INSUFFICIENT_TENDER');
  const changeMinor = cashEntries > 0 ? cashSum - cashDue : 0;

  const appliedPayments = tenders.map((t) => ({
    method: t.method,
    amountMinor: t.method === 'cash' ? cashDue : t.amountMinor,
    changeMinor: t.method === 'cash' ? changeMinor : 0,
    reference: t.reference?.trim() || null,
  }));

  return {
    currency,
    lines,
    totals: {
      subtotalMinor: rawTotals.subtotalMinor,
      discountMinor: rawTotals.discountMinor,
      taxMinor: rawTotals.taxMinor,
      totalMinor,
    },
    roundingMinor,
    costTotalMinor: rawTotals.costTotalMinor,
    tender: tenders[0]!,
    tenders,
    appliedPayments,
    changeMinor,
  };
}

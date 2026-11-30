import { calculateLine } from './money';
import { requireStock } from './stock';

/** Authoritative records from the server-side catalog. Never accept these from the browser. */
export type SaleVariant = Readonly<{
  id: string; name: string; sku: string | null;
  priceMinor: number; taxRateBps: number; taxMode?: 'exclusive' | 'inclusive';
  available: number; trackStock: boolean; currency: string;
}>;
export type RequestedSaleLine = Readonly<{
  variantId: string; quantity: number; discountMinor?: number;
}>;
export type Tender = Readonly<{ method: 'cash' | 'external_card' | 'manual_upi'; amountMinor: number }>;

export function quoteSale(
  requests: readonly RequestedSaleLine[],
  catalog: ReadonlyMap<string, SaleVariant>,
  tender: Tender
) {
  if (requests.length === 0 || requests.length > 200) throw new RangeError('invalid cart size');
  const seen = new Set<string>();
  const lines = requests.map((request) => {
    if (seen.has(request.variantId)) throw new RangeError('duplicate variant line');
    seen.add(request.variantId);
    const variant = catalog.get(request.variantId);
    if (!variant) throw new RangeError('unknown variant');
    if (variant.trackStock) requireStock(variant.available, request.quantity);
    const amounts = calculateLine({
      variantId:variant.id, quantity:request.quantity,
      unitPriceMinor:variant.priceMinor, discountMinor:request.discountMinor,
      taxRateBps:variant.taxRateBps, taxMode:variant.taxMode??'exclusive',
    });
    return {
      variantId:variant.id, nameSnapshot:variant.name, skuSnapshot:variant.sku,
      quantity:request.quantity, currency:variant.currency,
      unitPriceMinor:variant.priceMinor, taxMode:variant.taxMode??'exclusive',
      taxableMinor:(variant.taxMode??'exclusive')==='inclusive'
        ? amounts.totalMinor-amounts.taxMinor : amounts.subtotalMinor-amounts.discountMinor,
      ...amounts,
    };
  });
  const currency = lines[0]!.currency;
  if (lines.some((line) => line.currency !== currency)) throw new RangeError('mixed currencies are not supported');
  const totals = lines.reduce((acc, line) => {
    acc.subtotalMinor += line.subtotalMinor;
    acc.discountMinor += line.discountMinor;
    acc.taxMinor += line.taxMinor;
    acc.totalMinor += line.totalMinor;
    if (Object.values(acc).some((n) => !Number.isSafeInteger(n))) throw new RangeError('money overflow');
    return acc;
  }, { subtotalMinor:0, discountMinor:0, taxMinor:0, totalMinor:0 });
  if (!Number.isSafeInteger(tender.amountMinor) || tender.amountMinor < 0) throw new RangeError('invalid tender amount');
  if (tender.method === 'cash') {
    if (tender.amountMinor < totals.totalMinor) throw new RangeError('INSUFFICIENT_TENDER');
  } else if (tender.amountMinor !== totals.totalMinor) {
    throw new RangeError('NONCASH_TENDER_MISMATCH');
  }
  return { currency, lines, totals, tender, changeMinor:tender.method === 'cash' ? tender.amountMinor-totals.totalMinor : 0 };
}

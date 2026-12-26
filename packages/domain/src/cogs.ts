import { prorateCumulativeMinor } from './refund';

const assertNonNegInt = (n: number, label: string): void => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`${label} must be a nonnegative safe integer`);
};

const roundDivBigInt = (num: bigint, den: bigint): number => {
  if (den <= 0n) throw new RangeError('denominator must be positive');
  const sign = num < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  const res = ((abs + den / 2n) / den) * sign;
  if (res > BigInt(Number.MAX_SAFE_INTEGER) || res < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('money overflow');
  }
  return Number(res);
};

/**
 * Compute Moving Weighted Average Cost (WAC) outflow in O(1) using integer BigInt math.
 * Drains remaining totalCostMinor cleanly to 0 when the final units leave stock.
 */
export function allocateCogsOutflow(
  onHandQty: number,
  totalCostMinor: number,
  outflowQty: number,
  fallbackUnitCostMinor = 0
): { unitCostMinor: number; totalCostMinor: number } {
  if (!Number.isSafeInteger(outflowQty) || outflowQty <= 0) {
    throw new RangeError('outflowQty must be a positive safe integer');
  }
  assertNonNegInt(fallbackUnitCostMinor, 'fallbackUnitCostMinor');
  assertNonNegInt(onHandQty, 'onHandQty');
  assertNonNegInt(totalCostMinor, 'totalCostMinor');
  // A catalog's latest purchase cost is NOT an asset that can be expensed
  // retroactively. If the authoritative on-hand WAC pool is zero valued,
  // COGS remains zero until an authorized valuation or stock receipt posts.
  if (onHandQty > 0 && totalCostMinor === 0)
    return { unitCostMinor: 0, totalCostMinor: 0 };
  if (onHandQty === 0) {
    if (totalCostMinor > 0) throw new RangeError('nonempty cost pool with zero inventory');
    const total = BigInt(fallbackUnitCostMinor) * BigInt(outflowQty);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('money overflow');
    return { unitCostMinor: fallbackUnitCostMinor, totalCostMinor: Number(total) };
  }
  if (outflowQty >= onHandQty) {
    const unit = roundDivBigInt(BigInt(totalCostMinor), BigInt(outflowQty));
    return { unitCostMinor: unit, totalCostMinor };
  }
  const allocated = roundDivBigInt(BigInt(totalCostMinor) * BigInt(outflowQty), BigInt(onHandQty));
  const clamped = Math.min(totalCostMinor, Math.max(0, allocated));
  const unit = roundDivBigInt(BigInt(clamped), BigInt(outflowQty));
  return { unitCostMinor: unit, totalCostMinor: clamped };
}

/** Cost of selling an item whose stock is not tracked: there is no cost pool, only its catalogue cost per priced unit. */
export function untrackedCogs(unitCostMinor: number, quantity: number, priceBasisQuantity = 1): number {
  assertNonNegInt(unitCostMinor, 'unitCostMinor');
  assertNonNegInt(quantity, 'quantity');
  return roundDivBigInt(BigInt(unitCostMinor) * BigInt(quantity), BigInt(priceBasisQuantity));
}

/**
 * Distribute PO-level landed cost (shipping + duties) across PO lines with exact remainder conservation.
 */
export function allocateLandedCost(
  lines: readonly { id: string; quantity: number; unitCostMinor: number }[],
  extraCostMinor: number,
  method: 'by_value' | 'by_quantity' = 'by_value'
): Map<string, number> {
  assertNonNegInt(extraCostMinor, 'extraCostMinor');
  const out = new Map<string, number>();
  if (lines.length === 0) return out;
  if (extraCostMinor === 0) {
    for (const l of lines) out.set(l.id, 0);
    return out;
  }

  const weights = lines.map((l) => {
    if (!Number.isSafeInteger(l.quantity) || l.quantity <= 0) throw new RangeError('line quantity must be positive');
    assertNonNegInt(l.unitCostMinor, 'unitCostMinor');
    return method === 'by_value' ? BigInt(l.quantity) * BigInt(l.unitCostMinor) : BigInt(l.quantity);
  });
  let totalWeight = weights.reduce((a, b) => a + b, 0n);
  const effectiveWeights = totalWeight === 0n ? lines.map((l) => BigInt(l.quantity)) : weights;
  if (totalWeight === 0n) totalWeight = effectiveWeights.reduce((a, b) => a + b, 0n);

  const extra = BigInt(extraCostMinor);
  const base: bigint[] = [];
  const remainders: { idx: number; rem: bigint }[] = [];
  let sumBase = 0n;

  for (let i = 0; i < lines.length; i += 1) {
    const prod = extra * effectiveWeights[i]!;
    const floorVal = prod / totalWeight;
    base.push(floorVal);
    sumBase += floorVal;
    remainders.push({ idx: i, rem: prod % totalWeight });
  }

  let leftover = Number(extra - sumBase);
  remainders.sort((a, b) => (a.rem === b.rem ? a.idx - b.idx : b.rem > a.rem ? 1 : -1));
  for (let i = 0; i < leftover; i += 1) {
    const idx = remainders[i % remainders.length]!.idx;
    base[idx]! += 1n;
  }

  for (let i = 0; i < lines.length; i += 1) {
    const val = base[i]!;
    if (val > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('landed cost overflow');
    out.set(lines[i]!.id, Number(val));
  }
  return out;
}

/**
 * Prorate a PO line's allocated landed cost across partial receipts using cumulative half-up math.
 */
export function prorateLineLandedCost(
  lineExtraCostMinor: number,
  orderedQuantity: number,
  receivedBefore: number,
  receiveQuantity: number
): number {
  assertNonNegInt(lineExtraCostMinor, 'lineExtraCostMinor');
  if (lineExtraCostMinor === 0) return 0;
  return (
    prorateCumulativeMinor(lineExtraCostMinor, orderedQuantity, receivedBefore + receiveQuantity) -
    prorateCumulativeMinor(lineExtraCostMinor, orderedQuantity, receivedBefore)
  );
}

/**
 * Cumulative half-up COGS reversal for returns, preserving exact total across partial returns.
 */
export function allocateReturnCogs(
  originalCogsTotalMinor: number,
  soldQuantity: number,
  returnedBefore: number,
  returnQuantity: number
): number {
  assertNonNegInt(originalCogsTotalMinor, 'originalCogsTotalMinor');
  if (originalCogsTotalMinor === 0) return 0;
  return (
    prorateCumulativeMinor(originalCogsTotalMinor, soldQuantity, returnedBefore + returnQuantity) -
    prorateCumulativeMinor(originalCogsTotalMinor, soldQuantity, returnedBefore)
  );
}

/**
 * Compute gross margin in basis points (e.g. 4250 = 42.50%) from Net Revenue (Excl. Tax) and Net COGS.
 */
export function calculateMarginBps(netRevenueExclTaxMinor: number, netCogsMinor: number): number {
  if (!Number.isSafeInteger(netRevenueExclTaxMinor) || !Number.isSafeInteger(netCogsMinor)) {
    throw new RangeError('revenue and cogs must be safe integers');
  }
  if (netRevenueExclTaxMinor <= 0) return 0;
  const profit = BigInt(netRevenueExclTaxMinor) - BigInt(netCogsMinor);
  return roundDivBigInt(profit * 10000n, BigInt(netRevenueExclTaxMinor));
}

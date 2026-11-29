/**
 * Pure stock guard. Actual changes MUST use D1 guarded writes in the same
 * transaction as a sale and stock-movement entry; this function is not a lock.
 */
export function nextStock(current: number, delta: number, allowNegative = false): number {
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(delta)) throw new RangeError('stock units must be safe integers');
  const next = current + delta;
  if (!Number.isSafeInteger(next)) throw new RangeError('stock overflow');
  if (!allowNegative && next < 0) throw new RangeError('INSUFFICIENT_STOCK');
  return next;
}

export function requireStock(current: number, requested: number): void {
  if (!Number.isSafeInteger(requested) || requested <= 0) throw new RangeError('invalid quantity');
  nextStock(current, -requested);
}

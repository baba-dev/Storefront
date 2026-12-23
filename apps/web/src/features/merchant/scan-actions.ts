import type { InventoryCountLine, PurchaseOrderLine } from '../../api';

export type ReceiveScan =
  | { kind: 'added'; itemId: string; recv: Record<string, string> }
  | { kind: 'full'; itemId: string; recv: Record<string, string> }
  | { kind: 'weighed'; itemId: string; recv: Record<string, string> }
  | { kind: 'not-on-order'; recv: Record<string, string> };

/** One scanned unit received against a purchase order line, never beyond what is still outstanding. */
export function receiveScan(items: readonly Pick<PurchaseOrderLine, 'id' | 'variantId' | 'quantity' | 'receivedQuantity'>[], recv: Record<string, string>, variantId: string, weighed = false): ReceiveScan {
  const line = items.find((l) => l.variantId === variantId);
  if (!line) return { kind: 'not-on-order', recv };
  if (weighed) return { kind: 'weighed', itemId: line.id, recv };
  const current = Math.max(0, Math.floor(Number(recv[line.id] ?? 0)) || 0);
  if (line.quantity - line.receivedQuantity <= 0 || current >= line.quantity - line.receivedQuantity) return { kind: 'full', itemId: line.id, recv };
  return { kind: 'added', itemId: line.id, recv: { ...recv, [line.id]: String(current + 1) } };
}

export type CountScan =
  | { kind: 'added'; variantId: string; previous: string | undefined; values: Record<string, string> }
  | { kind: 'weighed'; values: Record<string, string> }
  | { kind: 'not-in-count'; values: Record<string, string> };

/** One scanned unit added to a count line. Weighed lines are never guessed: they need a measured quantity. */
export function countScan(lines: readonly Pick<InventoryCountLine, 'variantId' | 'quantityScale'>[], values: Record<string, string>, variantId: string): CountScan {
  const line = lines.find((l) => l.variantId === variantId);
  if (!line) return { kind: 'not-in-count', values };
  if ((line.quantityScale ?? 1) > 1) return { kind: 'weighed', values };
  const previous = values[variantId];
  const base = Number(previous ?? 0);
  return { kind: 'added', variantId, previous, values: { ...values, [variantId]: String((Number.isFinite(base) ? Math.floor(base) : 0) + 1) } };
}

/** Scanning may change receive quantities only while the order is open and no receive is running or of unknown outcome (a retry must resend the exact same quantities). */
export function canScanReceive(s: { status: string; writable: boolean; unknown: boolean; busy: boolean }): boolean {
  return s.writable && !s.unknown && !s.busy && s.status !== 'received' && s.status !== 'cancelled';
}

/** Undo one scan: take one unit off, never restore an old snapshot (other scans since then stay counted). */
export function undoCountScan(values: Record<string, string>, variantId: string, previous: string | undefined): Record<string, string> {
  const current = Number(values[variantId]);
  if (!Number.isFinite(current)) return values;
  const next = Math.max(0, Math.floor(current) - 1);
  const out = { ...values };
  if (next === 0 && previous === undefined) delete out[variantId]; else out[variantId] = String(next);
  return out;
}

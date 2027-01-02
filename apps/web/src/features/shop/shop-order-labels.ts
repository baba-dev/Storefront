import type { ShopFulfilment, ShopOrderStatusValue, ShopPaymentPreference, ShopPaymentState } from '@storefront/contracts';
import type { Tone } from '@storefront/ui';

/** Every status the server knows, in the order a shop order moves through them. */
export const ORDER_STATUSES: ShopOrderStatusValue[] = ['new', 'confirmed', 'packed', 'shipped', 'ready', 'completed', 'cancelled'];

export const statusLabel: Record<ShopOrderStatusValue, string> = {
  new: 'New', confirmed: 'Confirmed', packed: 'Packed', shipped: 'Shipped', ready: 'Ready for pickup', completed: 'Completed', cancelled: 'Cancelled',
};
export const statusTone = (s: ShopOrderStatusValue): Tone => s === 'new' ? 'warn' : s === 'completed' ? 'success' : s === 'cancelled' ? 'danger' : 'info';

export const fulfilmentLabel: Record<ShopFulfilment, string> = { delivery: 'Delivery', pickup: 'Pickup' };
export const preferenceLabel: Record<ShopPaymentPreference, string> = { upi: 'UPI', cod: 'Cash on delivery', pickup: 'Pay at pickup' };
/** Payment is only ever "confirmed" after the merchant did so; until then it is described as waiting. */
export const paymentStateLabel: Record<ShopPaymentState, string> = { awaiting: 'Awaiting payment confirmation', confirmed: 'Payment confirmed' };
export const paymentStateTone = (s: ShopPaymentState): Tone => s === 'confirmed' ? 'success' : 'warn';

/** The path an order follows. The server only ever allows the next step on this path. */
export const pathFor = (f: ShopFulfilment): ShopOrderStatusValue[] =>
  f === 'delivery' ? ['new', 'confirmed', 'packed', 'shipped', 'completed'] : ['new', 'confirmed', 'packed', 'ready', 'completed'];
export function nextStatus(status: ShopOrderStatusValue, f: ShopFulfilment): ShopOrderStatusValue | null {
  const path = pathFor(f); const i = path.indexOf(status);
  return i >= 0 && i < path.length - 1 ? path[i + 1]! : null;
}
export const advanceLabel: Partial<Record<ShopOrderStatusValue, string>> = {
  confirmed: 'Accept order', packed: 'Mark as packed', shipped: 'Mark as shipped', ready: 'Mark ready for pickup', completed: 'Mark as completed',
};

/** "5 min ago" style age from Unix seconds. */
export function ageLabel(createdAtSec: number, nowMs = Date.now()): string {
  const s = Math.max(0, Math.floor(nowMs / 1000) - createdAtSec);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export const whenLabel = (sec: number): string => new Date(sec * 1000).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

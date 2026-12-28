import type { ShopAddress, ShopFulfilment, ShopOrderStatusValue, ShopPaymentPreference, ShopPaymentState } from '@storefront/contracts';

/** One row of GET /api/v1/shop-orders. Money is integer minor units; timestamps are Unix seconds. */
export type AdminShopOrder = {
  id: string; code: string; status: ShopOrderStatusValue; paymentState: ShopPaymentState; paymentPreference: ShopPaymentPreference;
  fulfilment: ShopFulfilment; customerName: string; customerPhone: string; customerEmail: string | null; address: ShopAddress | null;
  currency: string; subtotalMinor: number; deliveryFeeMinor: number; totalMinor: number;
  /** The sale created when payment was confirmed; null until then. */
  orderId: string | null; createdAt: number; updatedAt: number;
};
export type AdminShopOrderItem = { id: string; variantId: string | null; name: string; sku: string | null; quantity: number; unitPriceMinor: number; lineTotalMinor: number };
export type AdminShopOrderDetail = AdminShopOrder & { items: AdminShopOrderItem[] };
export type AdminShopOrderPage = { data: AdminShopOrder[]; page: { cursor: string | null } };
export type ConfirmPaymentMethod = 'manual_upi' | 'cash';

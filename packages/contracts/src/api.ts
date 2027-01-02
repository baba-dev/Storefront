import type { ReceiptSettings } from './receipts';
/**
 * Shared API result shape. PR-B imports these types from @storefront/contracts
 * rather than duplicating financial DTOs in the browser.
 * API responses must be treated as untrusted until parsed/validated.
 */
export type ApiEnvelope<T> = { data: T };
export type ApiPage<T> = { data: T[]; page: { cursor: string | null } };
export type ApiErrorEnvelope = { error: { code: string; message: string; details: unknown[] } };
export type MerchantRole = 'owner' | 'manager' | 'cashier' | 'inventory';
export type MoneyMinor = number;
export type UnixSeconds = number;
export type MemberOrg = { organizationId: string; name: string; role: MerchantRole };
export type AuthSession = ReceiptSettings & {
  id: string; email: string; organizationId: string; role: MerchantRole;
  csrfToken: string; emailVerified?: boolean; organizations?: MemberOrg[];
  storeId?: string; registerId?: string;
};
export type OrganizationProfile = ReceiptSettings & {
  id: string; name: string; currency: string; createdAt?: UnixSeconds;
  defaultTaxRateBps: number; taxInclusive: boolean; cashRoundingMinor: number;
  receiptHeader: string | null; receiptFooter: string | null; taxId: string | null;
  fiscalYearStartMonth: number;
};
export type Store = {
  phone?: string | null; email?: string | null; website?: string | null;
  id: string; name: string; timezone: string; address?: string | null;
  code?: string | null; active?: boolean; createdAt: UnixSeconds;
};
export type Register = { id: string; storeId: string; name: string; active?: boolean };
export type Category = { id: string; name: string };
export type ProductSummary = {
  id: string; name: string; description?: string | null; brand?: string | null; status: 'active' | 'archived';
  categoryId: string | null; imageAssetId?: string | null; createdAt: UnixSeconds;
  variantId: string | null; variantName: string | null; sku: string | null;
  barcode: string | null; unit?: string; taxCode?: string | null;
  priceMinor: MoneyMinor | null; costMinor?: MoneyMinor | null;
  taxRateBps?: number | null; taxMode?: 'exclusive' | 'inclusive'; currency: string | null; stock: number | null;
};
export type Variant = {
  id: string; productId: string; name: string; sku: string | null; barcode: string | null; barcodeAliases?: string[];
  unit?: string; taxCode?: string | null;
  priceMinor: MoneyMinor; costMinor?: MoneyMinor; taxRateBps: number; taxMode?: 'exclusive' | 'inclusive';
  currency: string; trackStock: boolean | number;
  trackingMode?: 'none'|'serial';
  batchTracking?: boolean;
  measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;scalePlu?:string|null;selectedQuantity?:number;
  isBundle?:boolean|number;
  selectedSerialItem?: { id:string; identifier:string; kind:'serial'|'imei'; warrantyMonths:number };
};
export type ExistingSkuMode = 'strict' | 'ignore' | 'update';
export type CatalogImportVariantInput = {
  variantName?: string;
  sku: string;
  barcode?: string;
  unit?: string;
  taxCode?: string;
  priceMinor: MoneyMinor;
  costMinor?: MoneyMinor;
  taxRateBps?: number;
  taxMode?: 'exclusive' | 'inclusive';
  trackStock?: boolean;
  initialStock?: number;
  /** True only when the imported source explicitly contains an on-hand count. */
  stockProvided?: boolean;
  lowStockThreshold?: number;
};
export type CatalogImportProductInput = {
  name: string;
  category?: string;
  brand?: string;
  description?: string;
  status?: 'active' | 'archived';
  variants: CatalogImportVariantInput[];
};
export type StockBalance = {
  storeId: string; variantId: string; name: string; sku: string | null;
  quantity: number; version: number; priceMinor: MoneyMinor; lowStockThreshold?: number;
  avgCostMinor?: MoneyMinor; totalCostMinor?: MoneyMinor; retailValueMinor?: MoneyMinor;
};
export type InventoryMovement = {
  id: string; storeId: string; variantId: string; delta: number; reason: string;
  referenceId: string | null; unitCostMinor?: MoneyMinor; costDeltaMinor?: number;
  createdAt: UnixSeconds;
};
export type InventoryCountStatus = 'draft' | 'submitted' | 'approved' | 'rejected';
export type InventoryCountLine = {
  variantId: string; productName: string; variantName: string; sku: string | null;
  expectedQuantity: number | null; expectedVersion: number | null; countedQuantity: number | null;
  discrepancyQuantity: number | null; updatedAt: UnixSeconds;
};
export type InventoryCount = {
  id: string; storeId: string; kind: 'cycle' | 'full'; name: string; status: InventoryCountStatus;
  note: string | null; createdAt: UnixSeconds; updatedAt: UnixSeconds;
  submittedAt?: UnixSeconds | null; approvedAt?: UnixSeconds | null;
  lineCount?: number; countedCount?: number; absoluteDiscrepancy?: number | null;
  lines?: InventoryCountLine[];
};
export type ReorderSuggestion = {
  variantId: string; productName: string; variantName: string; sku: string | null;
  onHand: number; onOrder: number; reorderPoint: number; targetStock: number; effectiveTarget: number;
  leadTimeDays: number; safetyStock: number; sold30: number; dailyVelocity: number; daysCover: number | null;
  suggestedQuantity: number; preferredSupplierId: string | null; enabled: boolean | number; alert: boolean;
  snoozedUntil?: UnixSeconds | null;
};
export type CatalogBulkPreviewRow = {
  variantId: string; catalogVersion: number; productId: string; productName: string; variantName: string; sku: string | null;
  priceMinor: MoneyMinor; newPriceMinor: MoneyMinor; costMinor: MoneyMinor; newCostMinor: MoneyMinor;
  categoryId: string | null; newCategoryId: string | null; status: 'active'|'archived'; newStatus: 'active'|'archived';
};
export type SerialItem = {
  id:string;storeId:string;variantId:string;kind:'serial'|'imei';identifier:string;
  status:'in_stock'|'sold'|'returned'|'repair'|'retired';warrantyMonths:number;note:string|null;
  receivedAt:UnixSeconds;soldOrderId:string|null;soldAt:UnixSeconds|null;warrantyExpiresAt:UnixSeconds|null;
  productName?:string;variantName?:string;sku?:string|null;
};
export type Customer = {
  id: string; name: string; email: string | null; phone: string | null;
  notes: string | null; taxId?: string | null; createdAt?: UnixSeconds;
  orderCount?: number; lifetimeMinor?: MoneyMinor;
};
export type RegisterSession = {
  id: string; registerId: string; storeId?: string; openedAt: UnixSeconds; openingCashMinor: MoneyMinor;
  closedAt?: UnixSeconds | null; closingCashMinor?: MoneyMinor | null;
  expectedCashAtCloseMinor?: MoneyMinor | null; cashVarianceAtCloseMinor?: MoneyMinor | null;
  closedBy?: string | null; closeNotes?: string | null;
};
export type SaleTenderMethod = 'cash' | 'external_card' | 'manual_upi' | 'store_credit';
export type SaleWalletSnapshot = {
  storeCreditAppliedMinor?: MoneyMinor; storeCreditBalanceMinor?: MoneyMinor;
  loyaltyEarnedPoints?: number; loyaltyRedeemedPoints?: number; loyaltyBalance?: number;
};
export type SaleReceipt = SaleWalletSnapshot & {
  id: string; orderNumber?: string | null; status: 'completed'; currency: string;
  subtotalMinor: MoneyMinor; discountMinor: MoneyMinor; taxMinor: MoneyMinor;
  roundingMinor?: MoneyMinor; totalMinor: MoneyMinor;
  changeMinor: MoneyMinor; storeId: string; paymentMethod: SaleTenderMethod;
  paymentVerification: 'cashier_attested'; createdAt: UnixSeconds;
};
export type SaleOrderSummary = SaleWalletSnapshot & {
  id: string; orderNumber?: string | null; storeId: string; registerSessionId: string | null; customerId?: string | null;
  customerName?: string | null; status: string; currency: string; subtotalMinor: MoneyMinor;
  discountMinor: MoneyMinor; taxMinor: MoneyMinor; roundingMinor?: MoneyMinor; totalMinor: MoneyMinor;
  paymentMethods?: SaleTenderMethod[]; createdAt: UnixSeconds;
};
export type SaleOrderLine = {
  imageUrl?: string | null; shortDescription?: string | null;
  id: string; variantId: string | null; name: string; sku: string | null; quantity: number;
  unitPriceMinor: MoneyMinor; discountMinor: MoneyMinor; taxMinor: MoneyMinor; totalMinor: MoneyMinor;
  taxMode?: 'exclusive' | 'inclusive'; taxableMinor?: MoneyMinor; returnedQuantity?: number;
  quantityScale?:number;priceBasisQuantity?:number;unit?:string;
};
export type SaleOrderDetail = SaleOrderSummary & {
  cashierId: string; cashierEmail?: string | null; customerTaxId?: string | null; items: SaleOrderLine[];
  payments: Array<{
    id: string; method: SaleTenderMethod; amountMinor: MoneyMinor; changeMinor?: MoneyMinor;
    status: string; reference?: string | null;
    verification?: 'cashier_attested' | 'provider_verified'; attestedByUserId?: string | null;
  }>;
};
export type SalesSummary = {
  orderCount: number; grossSalesMinor: MoneyMinor; taxMinor: MoneyMinor;
  refundedMinor: MoneyMinor; netSalesMinor: MoneyMinor; refundedTaxMinor?: MoneyMinor; netTaxMinor?: MoneyMinor;
  netRevenueExclTaxMinor?: MoneyMinor;
  grossCogsMinor?: MoneyMinor; restockedCogsMinor?: MoneyMinor; netCogsMinor?: MoneyMinor;
  cogsMinor?: MoneyMinor; grossProfitMinor?: MoneyMinor; grossMarginMinor?: MoneyMinor;
  grossMarginBps?: number; shrinkageMinor?: MoneyMinor;
  byTender?: Array<{ method: SaleTenderMethod; amountMinor: MoneyMinor; count: number }>;
  byDay?: Array<{ date: string; amountMinor: MoneyMinor; cogsMinor?: MoneyMinor }>;
};
export type ProductReportRow = {
  variantId: string; name: string; sku: string | null; quantitySold: number;
  grossMinor: MoneyMinor; cogsMinor?: MoneyMinor; grossProfitMinor?: MoneyMinor; marginBps?: number;
};
export type ValuationRow = {
  storeId: string; storeName: string; variantId: string; productName: string;
  variantName: string; sku: string | null; categoryId: string | null; categoryName: string | null;
  onHand: number; avgCostMinor: MoneyMinor; totalCostMinor: MoneyMinor;
  priceMinor: MoneyMinor; retailValueMinor: MoneyMinor; potentialProfitMinor: MoneyMinor; marginBps: number;
};
export type ValuationSummary = {
  totalUnits: number; totalCostMinor: MoneyMinor; totalRetailMinor: MoneyMinor;
  potentialProfitMinor: MoneyMinor; marginBps: number;
  byCategory: Array<{ categoryId: string | null; categoryName: string; units: number; totalCostMinor: MoneyMinor; totalRetailMinor: MoneyMinor }>;
  rows: ValuationRow[];
};
export type CashierReportRow = {
  cashierId: string; cashierEmail: string; orderCount: number; grossSalesMinor: MoneyMinor;
  discountMinor: MoneyMinor; refundedMinor: MoneyMinor; netSalesMinor: MoneyMinor;
};
export type AuditLogEntry = {
  id: string; actorId: string | null; actorEmail?: string | null;
  action: string; targetId: string | null; detailJson: string | null; createdAt: UnixSeconds;
};
export type PlanSummary = {
  plan: 'free' | 'pro' | 'business';
  limits: { stores: number; registers: number; products: number };
  usage: { stores: number; registers: number; products: number };
  providerConnected: false;
};
export type WooStatus = {
  id: string; status: string; siteUrl: string; createdAt: UnixSeconds;
  pendingWebhookEvents: number; lastSyncAt: UnixSeconds | null;
  fieldOwnership: { catalog: 'woocommerce'; physicalStock: 'storefront' };
  fulfillmentStoreId: string | null;
};
export type PurchaseOrderLine = {
  id: string; variantId: string; name?: string; quantity: number;
  receivedQuantity: number; unitCostMinor: MoneyMinor;
  landedUnitCostMinor?: MoneyMinor;
};
export type LandedAllocationMethod = 'by_value' | 'by_quantity';
export type PurchaseOrder = {
  id: string; storeId: string; supplierId: string; status: 'ordered' | 'partial' | 'received' | 'cancelled';
  shippingCostMinor?: MoneyMinor; otherCostMinor?: MoneyMinor; landedAllocation?: LandedAllocationMethod;
  createdAt: UnixSeconds; items: PurchaseOrderLine[];
};

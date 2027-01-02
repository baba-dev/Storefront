/**
 * Frontend view of the API v1 contract (docs/api-contract.md).
 */
import type { StorefrontRole } from '@storefront/domain';

export type Id = string;
export type Money = number;
export type Page<T> = { data: T[]; page: { cursor: string | null } };
export type One<T> = { data: T };

export type User = { id: Id; email: string; name: string; emailVerified: boolean };
export type Organization = {
  id: Id; name: string; currency: string; locale: string;
  defaultTaxRateBps?: number;
  taxInclusive?: boolean;
  receiptHeader?: string | null; receiptFooter?: string | null;
  /** Receipt designer config (JSON; see lib/receipt/template.ts). Proposed contract field. */
  receiptTemplate?: unknown;
  /** Server-resolved URL of the receipt logo (from receiptTemplate.logoAssetId). Proposed contract field. */
  logoUrl?: string | null;
  cashRoundingMinor?: number;
  taxId?: string | null;
  fiscalYearStartMonth?: number;
  plan?: string;
};
export type Store = { id: Id; name: string; address?: string | null; phone?: string | null; email?: string | null; website?: string | null; code?: string | null; timezone?: string; active: boolean };
export type Register = { id: Id; storeId: Id; name: string; active: boolean };
export type Me = {
  user: User;
  organization: Organization | null;
  role: StorefrontRole | null;
  stores: Store[];
  csrfToken?: string;
};
export type TeamMember = { id: Id; name: string; email: string; role: StorefrontRole; status: 'active' | 'invited' | 'disabled'; storeIds: Id[]; hasPin?: boolean };
export type TeamOperator = { id: Id; email: string; name: string; role: StorefrontRole; hasPin: boolean };
export type Category = { id: Id; name: string };
export type Variant = {
  id: Id; productId: Id; name: string; sku: string; barcode?: string | null; barcodeAliases?: string[];
  priceMinor: Money; costMinor?: Money; currency: string; unit?: string; taxCode?: string | null;
  taxRateBps?: number; taxMode?: 'exclusive' | 'inclusive'; trackStock: boolean; allowBackorder?: boolean;
  trackingMode?: 'none'|'serial';
  batchTracking?: boolean;
  measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;scalePlu?:string|null;selectedQuantity?:number;
  isBundle?:boolean;
  selectedSerialItem?: {id:Id;identifier:string;kind:'serial'|'imei';warrantyMonths:number};
};
export type BulkBarcodeResult = { variantId: Id; status: 'generated' | 'already_has_code' | 'inactive' | 'not_found' | 'failed'; barcode?: string };
export type Product = {
  id: Id; name: string; categoryId?: Id | null; brand?: string | null; description?: string | null; imageUrl?: string | null; active: boolean;
  /** Online shop fields (live API only). Absent in demo data; the shop defaults to showing every product. */
  shopVisible?: boolean; shopFeatured?: boolean; shopDescription?: string | null; shopSort?: number | null;
  variants: Variant[];
};
export type InventoryItem = {
  variantId: Id; storeId: Id; onHand: number; lowStockThreshold?: number;
  avgCostMinor?: Money; totalCostMinor?: Money; retailValueMinor?: Money;
  measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;unit?:string;
};
export type InventoryMovement = {
  id: Id; variantId: Id; storeId: Id; delta: number; reason: string; note?: string | null; actor?: string;
  createdAt: string; reference?: string | null; unitCostMinor?: Money; costDeltaMinor?: number;
};
export type SerialItem = {
  id:Id;storeId:Id;variantId:Id;kind:'serial'|'imei';identifier:string;status:'in_stock'|'sold'|'returned'|'repair'|'retired';
  warrantyMonths:number;note:string|null;receivedAt:string;soldOrderId:Id|null;soldAt:string|null;warrantyExpiresAt:string|null;
  productName?:string;variantName?:string;sku?:string|null;
};
export type BundleDefinition={variantId:Id;productName:string;variantName:string;sku:string|null;priceMinor:Money;components:Array<{variantId:Id;productName:string;variantName:string;sku:string|null;quantity:number}>};
export type InventoryBatch = {
  id:Id;storeId:Id;variantId:Id;batchNumber:string;expiryAt:string|null;quantity:number;status:'active'|'quarantined'|'exhausted';
  note:string|null;receivedAt:string;productName?:string;variantName?:string;sku?:string|null;
};
export type InventoryCountStatus = 'draft' | 'submitted' | 'approved' | 'rejected';
export type InventoryCountLine = {
  variantId: Id; productName: string; variantName: string; sku: string | null;
  expectedQuantity: number | null; expectedVersion: number | null; countedQuantity: number | null;
  discrepancyQuantity: number | null; updatedAt: string;
  quantityScale?:number;quantityStep?:number;unit?:string;
};
export type InventoryCount = {
  id: Id; storeId: Id; kind: 'cycle' | 'full'; name: string; status: InventoryCountStatus;
  note: string | null; createdAt: string; updatedAt: string; submittedAt?: string | null; approvedAt?: string | null;
  lineCount?: number; countedCount?: number; absoluteDiscrepancy?: number | null; lines?: InventoryCountLine[];
};
export type ReorderSuggestion = {
  variantId: Id; productName: string; variantName: string; sku: string | null;
  onHand: number; onOrder: number; reorderPoint: number; targetStock: number; effectiveTarget: number;
  leadTimeDays: number; safetyStock: number; sold30: number; dailyVelocity: number; daysCover: number | null;
  suggestedQuantity: number; preferredSupplierId: Id | null; enabled: boolean; alert: boolean; snoozedUntil?: string | null;
};
export type CatalogBulkEdit = {
  variantIds: Id[];
  price: {mode:'keep'}|{mode:'set';valueMinor:Money}|{mode:'percent';basisPoints:number};
  cost: {mode:'keep'}|{mode:'set';valueMinor:Money}|{mode:'percent';basisPoints:number};
  categoryId?: Id|null; status?: 'active'|'archived';
};
export type CatalogBulkPreviewRow = {
  variantId:Id;catalogVersion:number;productId:Id;productName:string;variantName:string;sku:string|null;
  priceMinor:Money;newPriceMinor:Money;costMinor:Money;newCostMinor:Money;categoryId:Id|null;newCategoryId:Id|null;
  status:'active'|'archived';newStatus:'active'|'archived';
};
export type TenderMethod = 'cash' | 'external_card' | 'manual_upi' | 'store_credit';
export type RegisterSessionSummary = {
  orderCount: number; totalMinor: Money; byTender: { method: TenderMethod; amountMinor: Money }[];
  cashSalesMinor?: Money; cashInMinor?: Money; cashOutMinor?: Money; cashRefundMinor?: Money;
  cashMovementCount?: number; closeAuditCount?: number; cashSnapshotDriftMinor?: Money;
};
export type RegisterSession = {
  id: Id; registerId: Id; registerName?: string; storeId: Id; storeName?: string;
  openedBy?: string; openedByEmail?: string | null;
  openedAt: string; closedAt?: string | null; openingCashMinor: Money;
  expectedCashMinor?: Money; countedCashMinor?: Money; varianceMinor?: Money;
  closeNotes?: string | null;
  summary?: RegisterSessionSummary;
};
export type OrderLine = {
  id: Id; variantId: Id; name: string; sku: string; quantity: number;
  unitPriceMinor: Money; discountMinor: Money; taxMinor: Money; totalMinor: Money;
  taxMode?: 'exclusive' | 'inclusive'; taxableMinor?: Money; returnedQuantity?: number;
  /** Proposed contract fields for the Beautiful receipt preset. */
  imageUrl?: string | null; shortDescription?: string | null;
  quantityScale?:number;priceBasisQuantity?:number;unit?:string;
  batches?: {id:Id;batchNumber:string;quantity:number;returnedQuantity:number;expiryAt?:string|null}[];
  serials?: Array<{id:Id;identifier:string;kind:'serial'|'imei';status:'in_stock'|'sold'|'returned'|'repair'|'retired';warrantyExpiresAt?:string|null}>;
  bundleComponents?:Array<{variantId:Id;productName:string;variantName:string;sku:string|null;quantityPerBundle:number;totalQuantity:number}>;
};
export type Payment = {
  id: Id; method: TenderMethod; amountMinor: Money; changeMinor?: Money;
  reference?: string | null; confirmedBy?: 'cashier' | 'gateway'; attestedByUserId?: Id | null;
};
export type OrderStatus = 'completed' | 'partially_returned' | 'returned' | 'pending_payment' | 'voided';
export type WalletSnapshot = {
  storeCreditAppliedMinor?:number; storeCreditBalanceMinor?:number;
  loyaltyEarnedPoints?:number; loyaltyRedeemedPoints?:number; loyaltyBalance?:number;
};
export type Order = WalletSnapshot & {
  id: Id; number: string; orderNumber?: string | null; storeId: Id; registerSessionId?: Id; createdAt: string; status: OrderStatus; currency: string;
  subtotalMinor: Money; discountMinor: Money; taxMinor: Money; roundingMinor?: Money; totalMinor: Money;
  customerId?: Id | null; customerName?: string | null; customerTaxId?: string | null;
  cashier?: string; paymentMethods?: TenderMethod[]; lines: OrderLine[]; payments: Payment[];
};
export type Receipt = {
  order: Order;
  store: { name: string; address?: string | null; phone?: string | null; email?: string | null; website?: string | null };
  organization: { name: string; receiptHeader?: string | null; receiptFooter?: string | null; taxId?: string | null; receiptTemplate?: unknown; logoUrl?: string | null };
  printedAt: string;
};
export type Customer = {
  id: Id; name: string; email?: string | null; phone?: string | null; notes?: string | null;
  taxId?: string | null; createdAt: string; orderCount?: number; lifetimeMinor?: Money;
};
export type CheckoutTenderLine = {
  method: TenderMethod; amountMinor: Money; attestedByCashier?: boolean; reference?: string;
};
export type CheckoutBody = {
  loyaltyRedeemPoints?:number; provisional?:boolean;
  registerSessionId: Id; idempotencyKey: Id;
  lines: { variantId: Id; quantity: number; discountMinor?: number; serialItemIds?: Id[] }[];
  tender: CheckoutTenderLine;
  tenders?: CheckoutTenderLine[];
  expectedPayableMinor?: Money;
  quoteToken?: string;
  customerId?: Id;
  overrideToken?: string;
};
export type ReturnBody = {
  idempotencyKey: Id; registerSessionId?: Id; overrideToken?: string; attestedByCashier?: boolean; reason: string; restock: boolean;
  lines: { orderLineId: Id; quantity: number; restock?: boolean; serialItemIds?: Id[];batchReturns?:{id:Id;quantity:number}[] }[];
  refundTender: TenderMethod;
  expectedRefundMinor?:Money;
  expectedPayouts?:{method:TenderMethod;amountMinor:Money}[];
};
export type ReturnQuote={amountMinor:Money;roundingMinor:Money;payouts:{method:TenderMethod;amountMinor:Money}[]};
export type ReportSummary = {
  currency: string; grossSalesMinor: Money; netSalesMinor: Money; orderCount: number; averageOrderMinor: Money; refundsMinor: Money; taxMinor: Money;
  discountMinor?: Money; refundCount?: number;
  netTaxMinor?: Money; netRevenueExclTaxMinor?: Money;
  grossCogsMinor?: Money; restockedCogsMinor?: Money; netCogsMinor?: Money;
  cogsMinor?: Money; grossProfitMinor?: Money; grossMarginMinor?: Money; grossMarginBps?: number; shrinkageMinor?: Money;
  byTender: { method: TenderMethod; amountMinor: Money; count: number }[];
  byDay: { date: string; amountMinor: Money; cogsMinor?: Money; orderCount?: number }[];
};
export type ProductReportRow = {
  variantId: Id; name: string; sku: string; quantity: number; revenueMinor: Money;
  cogsMinor?: Money; grossProfitMinor?: Money; marginBps?: number;
};
export type ValuationRow = {
  storeId: Id; storeName: string; variantId: Id; productName: string; variantName: string;
  sku: string | null; categoryId: Id | null; categoryName: string | null;
  onHand: number; avgCostMinor: Money; totalCostMinor: Money;
  priceMinor: Money; retailValueMinor: Money; potentialProfitMinor: Money; marginBps: number;
};
export type ValuationSummary = {
  totalUnits: number; totalCostMinor: Money; totalRetailMinor: Money;
  potentialProfitMinor: Money; marginBps: number;
  byCategory: Array<{ categoryId: Id | null; categoryName: string; units: number; totalCostMinor: Money; totalRetailMinor: Money }>;
  rows: ValuationRow[];
};
export type CashierReportRow = {
  cashierId: Id; cashierEmail: string; orderCount: number; grossSalesMinor: Money;
  discountMinor: Money; refundedMinor: Money; netSalesMinor: Money;
};
export type ReportRange = { storeId: Id; from: string; to: string };
export type CategoryReportRow = {
  categoryId: Id | null; categoryName: string; orderCount: number; productCount: number; units: number;
  grossSalesMinor: Money; refundedMinor: Money; discountMinor: Money; netRevenueExclTaxMinor: Money;
  cogsMinor: Money; grossProfitMinor: Money; marginBps: number; shareBps: number;
};
export type CustomerReportRow = {
  customerId: Id; name: string; email: string | null; phone: string | null; orderCount: number;
  grossSalesMinor: Money; refundedMinor: Money; netSalesMinor: Money; averageOrderMinor: Money;
  firstOrderAt: string; lastOrderAt: string; isNew: boolean;
};
export type CustomerReport = { identifiedCustomers: number; newCustomers: number; walkIn: { orderCount: number; grossSalesMinor: Money }; rows: CustomerReportRow[] };
export type TaxReportRow = {
  rateBps: number; taxMode: string; orderCount: number; taxableMinor: Money; taxMinor: Money; grossMinor: Money;
  refundedTaxMinor: Money; netTaxMinor: Money; netTaxableMinor: Money;
};
export type TaxReport = { totalTaxMinor: Money; totalRefundedTaxMinor: Money; totalNetTaxMinor: Money; rows: TaxReportRow[] };
export type CashUpRow = {
  id: Id; registerName: string; storeName: string; openedByEmail: string | null; closedByEmail: string | null;
  openedAt: string; closedAt: string | null; openingCashMinor: Money; countedCashMinor: Money | null; expectedCashMinor: Money | null;
  varianceMinor: Money | null; notes: string | null; orderCount: number; salesMinor: Money; status: 'open' | 'closed';
};
export type CashUpReport = { sessionCount: number; openCount: number; exactCount: number; netVarianceMinor: Money; shortMinor: Money; overMinor: Money; sessions: CashUpRow[] };
export type StockHealthStatus = 'out' | 'low' | 'dead' | 'healthy';
export type StockHealthRow = {
  status: StockHealthStatus; storeId: Id; storeName: string; variantId: Id; productName: string; variantName: string; sku: string | null;
  categoryName: string; onHand: number; threshold: number; costMinor: Money; priceMinor: Money; soldUnits: number; daysOfCover: number | null;
};
export type StockHealthBucket = { items: number; units: number; costMinor: Money };
export type StockHealth = { days: number; out: StockHealthBucket; low: StockHealthBucket; dead: StockHealthBucket; healthy: StockHealthBucket; rows: StockHealthRow[] };
export type ViewScope = 'orders' | 'products' | 'inventory' | 'customers' | 'reports';
export type ViewFilters = Record<string, string | number | boolean | null>;
export type SavedView = { id: Id; scope: ViewScope; name: string; filters: ViewFilters; createdAt: number };
export type ReportSchedule = {
  id: Id; storeId: Id | null; storeName: string | null; recipientEmail: string; frequency: 'daily' | 'weekly' | 'monthly';
  weekday: number | null; sendHour: number; enabled: boolean; lastRunAt: number | null; lastStatus: string | null; createdAt: number;
};
export type OrderQuery = {
  storeId: Id; from?: string; to?: string; search?: string; status?: string;
  cashierId?: Id; method?: string; minMinor?: Money; maxMinor?: Money;
};
export type AuditLogEntry = {
  id: Id; actorId: Id | null; actorEmail?: string | null; action: string;
  targetId: Id | null; detailJson: string | null; createdAt: string;
};
export type WooStatus = {
  connected: boolean; siteUrl?: string; lastSyncAt?: string | null; lastError?: string | null; pendingOutbox?: number;
  syncState?: 'paused' | 'active' | 'degraded' | 'quarantined'; pendingMappings?: number; openConflicts?: number;
  fulfillmentStoreId?: string | null; lastErrorCode?: string | null;
  fieldOwnership?: { price?: 'storefront' | 'woocommerce'; stock?: 'storefront' | 'woocommerce'; catalog?: 'storefront' | 'woocommerce' };
};
export type WooEvent = { id: Id; type: string; status: 'ok' | 'retrying' | 'failed'; at: string; message?: string | null; attempts?: number };
export type ExistingSkuMode = 'ignore' | 'update';
export type ImportStockMode = 'preserve' | 'add' | 'set';
export type ImportJobSummary = {id:string;storeId:string|null;existingSkuMode:string;stockMode:ImportStockMode;totalBatches:number;appliedBatches:number;createdAt:number;updatedAt:number;completedAt:number|null;sourceJobId?:string|null;deliveryReference?:string|null};

export type ImportFormat = 'woocommerce' | 'storefront' | 'custom';

export type ImportFieldKey =
  | 'name' | 'group' | 'variant' | 'sku' | 'barcode' | 'category' | 'brand'
  | 'price' | 'cost' | 'unit' | 'taxCode' | 'taxRate' | 'taxMode'
  | 'trackStock' | 'initialStock' | 'lowStockThreshold' | 'description' | 'status';

export type ImportRequest = {
  csvText?: string;
  matrix?: string[][];
  storeId?: Id;
  existingSkuMode?: ExistingSkuMode;
  stockMode?: ImportStockMode;
  mapping?: Record<ImportFieldKey, number>;
  forceStandard?: boolean;
  fileName?: string;
};

export type ImportPreview = {
  importId: Id;
  format?: ImportFormat;
  headers?: string[];
  mapping?: Record<ImportFieldKey, number>;
  rows: {
    row: number;
    name: string;
    variantName?: string;
    sku?: string;
    category?: string;
    priceMinor?: Money;
    costMinor?: Money;
    initialStock?: number;
    status: 'valid' | 'warning' | 'skipped' | 'error';
    messages: string[];
  }[];
  validCount: number;
  skippedCount?: number;
  warningCount?: number;
  errorCount: number;
  needsStore?: boolean;
  existingSkuMode?: ExistingSkuMode;
  stockMode?: ImportStockMode;
  stockChanges?: Array<{sku:string;before:number;after:number;delta:number;mode:string}>;
  resumedBatches?: number;
};

export type ImportCommitResult = {
  created: number;
  updated?: number;
  skipped?: number;
  categoriesCreated?: string[];
  recoveredBatches?: number;
  jobId?: string;
  deliveryReference?: string;
};

export type Transfer = { id: Id; fromStoreId: Id; toStoreId: Id; status: 'in_transit' | 'received'; lines: { variantId: Id; quantity: number }[]; createdAt: string; receivedAt?: string | null };
export type CashMovement = { id: Id; amountMinor: Money; reason: string; createdAt?: number; actorId?: Id; idempotencyKey?: Id | null };

export type PlanSummary = { plan: 'free' | 'pro' | 'business'; limits: { stores: number; registers: number; products: number }; usage: { stores: number; registers: number; products: number }; providerConnected: boolean };

export type Supplier = { id: Id; name: string; email?: string | null; phone?: string | null; createdAt?: string };
export type PurchaseOrderStatus = 'ordered' | 'partial' | 'received' | 'cancelled';
export type LandedAllocationMethod = 'by_value' | 'by_quantity';
export type PurchaseOrderLine = { id: Id; variantId: Id; name?: string; quantity: number; receivedQuantity: number; unitCostMinor: Money; landedUnitCostMinor?: Money };
export type PurchaseOrderSummary = { id: Id; storeId: Id; supplierId: Id; supplierName: string; status: PurchaseOrderStatus; shippingCostMinor?: Money; otherCostMinor?: Money; landedAllocation?: LandedAllocationMethod; createdAt: string };
export type PurchaseOrderDetail = { id: Id; storeId: Id; supplierId: Id; status: PurchaseOrderStatus; shippingCostMinor?: Money; otherCostMinor?: Money; landedAllocation?: LandedAllocationMethod; createdAt: string; items: PurchaseOrderLine[] };

export type ListParams = { cursor?: string | null; search?: string; categoryId?: string; storeId?: string; from?: string; to?: string; status?: string };

export type RegisterBootstrap = { categories: Category[]; products: Product[]; stock: InventoryItem[]; nextCursor?: string|null };
export type RegisterCatalogPage={cursor?:string;search?:string;categoryId?:string;limit?:number};

/** One interface, two implementations: live HTTP and the isolated demo service. */
export interface Api {
  readonly mode: 'live' | 'demo';
  me(): Promise<Me>;
  login(body: { email: string; password: string }): Promise<Me>;
  register(body: { name: string; email: string; password: string; organizationName: string; currency?: string }): Promise<Me>;
  logout(): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(body: { email: string; token: string; newPassword: string }): Promise<void>;
  verifyEmail(body: { email: string; token: string }): Promise<void>;
  resendVerification(email: string): Promise<void>;
  getPlan(): Promise<PlanSummary>;
  getOrganization(): Promise<Organization>;
  updateOrganization(body: Partial<Organization>): Promise<Organization>;
  listStores(): Promise<Store[]>;
  createStore(body: { name: string; address?: string; code?: string; timezone?: string }): Promise<Store>;
  updateStore(id: Id, body: Partial<Store>): Promise<Store>;
  listRegisters(): Promise<Register[]>;
  createRegister(body: { storeId: Id; name: string }): Promise<Register>;
  updateRegister(id: Id, body: Partial<Pick<Register, 'name' | 'active'>>): Promise<Register>;
  listTeam(): Promise<TeamMember[]>;
  listOperators(): Promise<TeamOperator[]>;
  setMyPin(pin: string | null): Promise<{ hasPin: boolean }>;
  pinSwitch(body: { userId: Id; pin: string }): Promise<Me>;
  requestManagerOverride(body: { action: 'discount' | 'refund' | 'drawer_open'; registerSessionId?: Id; managerUserId?: Id; pin?: string; email?: string; password?: string }): Promise<{ overrideToken: string; managerId: Id; expiresAt: number }>;
  inviteMember(body: { email: string; role: StorefrontRole; storeIds: Id[] }): Promise<TeamMember>;
  updateMember(id: Id, body: Partial<Pick<TeamMember, 'role' | 'status' | 'storeIds'>> & { pin?: string | null }): Promise<TeamMember>;
  listAuditLog(cursor?: string | null): Promise<Page<AuditLogEntry>>;
  listCategories(): Promise<Category[]>;
  createCategory(name: string): Promise<Category>;
  posBootstrap(storeId?: Id, page?:RegisterCatalogPage): Promise<RegisterBootstrap>;
  listAllProducts(params?: { search?: string; categoryId?: string }): Promise<Product[]>;
  getProduct(id: Id): Promise<Product>;
  createProduct(body: {
    name: string; categoryId?: Id | null; brand?: string | null; description?: string | null;
    shopVisible?: boolean; shopFeatured?: boolean; shopDescription?: string | null; shopSort?: number | null;
    variants: (Omit<Variant, 'id' | 'productId'> & { initialStock?: number; lowStockThreshold?: number })[];
  }): Promise<Product>;
  updateProduct(id: Id, body: Partial<Pick<Product, 'name' | 'categoryId' | 'brand' | 'description' | 'active' | 'shopVisible' | 'shopFeatured' | 'shopDescription' | 'shopSort'>>): Promise<Product>;
  createVariant(body: { productId: Id } & Omit<Variant, 'id' | 'productId'>): Promise<Variant>;
  generateVariantBarcode(id: Id): Promise<{ barcode: string }>;
  /** 1–100 variants per call. Never changes a variant that already has a primary code; each id gets its own status. */
  generateVariantBarcodes(variantIds: Id[]): Promise<BulkBarcodeResult[]>;
  addVariantBarcodeAlias(id: Id, barcode: string, format: 'auto'|'ean13'|'upca'|'ean8'|'code128'): Promise<{barcode:string}>;
  removeVariantBarcodeAlias(id: Id, barcode: string): Promise<{barcode:string}>;
  updateVariant(id: Id, body: Partial<Pick<Variant, 'name' | 'sku' | 'barcode' | 'priceMinor' | 'costMinor' | 'unit' | 'taxCode' | 'taxRateBps' | 'taxMode' | 'trackStock'>>): Promise<Variant>;
  findVariantByCode(code: string, storeId?:Id): Promise<Variant | null>;
  previewImport(input: string | ImportRequest): Promise<ImportPreview>;
  listImportJobs(): Promise<ImportJobSummary[]>;
  commitImport(importId: Id, opts?: { onProgress?: (done: number, total: number) => void; newDeliveryReference?: string }): Promise<ImportCommitResult>;
  listInventory(storeId: Id): Promise<InventoryItem[]>;
  updateStockThreshold(body: { storeId: Id; variantId: Id; lowStockThreshold: number }): Promise<void>;
  listMovements(storeId: Id, variantId?: Id): Promise<InventoryMovement[]>;
  listInventoryCounts(storeId: Id): Promise<InventoryCount[]>;
  getInventoryCount(id: Id): Promise<InventoryCount>;
  createInventoryCount(body: { storeId: Id; kind: 'cycle' | 'full'; name: string; note?: string; variantIds?: Id[] }): Promise<InventoryCount>;
  setInventoryCountLine(countId: Id, variantId: Id, countedQuantity: number): Promise<void>;
  submitInventoryCount(id: Id): Promise<InventoryCount>;
  approveInventoryCount(id: Id): Promise<InventoryCount>;
  rejectInventoryCount(id: Id, note: string): Promise<InventoryCount>;
  listReorderSuggestions(storeId: Id): Promise<ReorderSuggestion[]>;
  updateReorderPolicy(variantId: Id, body: { storeId: Id; reorderPoint: number; targetStock: number; leadTimeDays: number; safetyStock: number; preferredSupplierId?: Id | null; enabled: boolean }): Promise<void>;
  snoozeLowStockAlert(variantId: Id, storeId: Id, hours: number): Promise<void>;
  previewCatalogBulkUpdate(body: CatalogBulkEdit): Promise<{rows:CatalogBulkPreviewRow[];changedCount:number}>;
  commitCatalogBulkUpdate(body: CatalogBulkEdit, expectedVersions: Record<Id,number>, idempotencyKey: Id): Promise<{operationId:Id;updatedCount:number}>;
  listSerialItems(storeId:Id,variantId?:Id,status?:SerialItem['status']):Promise<SerialItem[]>;
  registerSerialItems(body:{storeId:Id;variantId:Id;kind:'serial'|'imei';identifiers:string[];warrantyMonths:number;note?:string}):Promise<void>;
  updateSerialItem(id:Id,body:{status?:'in_stock'|'repair'|'retired';note?:string|null}):Promise<void>;
  updateVariantTrackingMode(id:Id,mode:'none'|'serial'):Promise<void>;
  listInventoryBatches(storeId:Id,variantId?:Id):Promise<InventoryBatch[]>;
  registerInventoryBatch(body:{storeId:Id;variantId:Id;batchNumber:string;quantity:number;expiryAt?:number|null;note?:string}):Promise<void>;
  updateInventoryBatch(id:Id,body:{status?:'active'|'quarantined';expiryAt?:number|null;note?:string|null}):Promise<void>;
  updateVariantBatchTracking(id:Id,enabled:boolean):Promise<void>;
  updateVariantMeasurement(id:Id,body:{mode:'unit'}|{mode:'weighted';unit:'kg'|'l';scalePlu:string;quantityStep:number}):Promise<void>;
  listBundles():Promise<BundleDefinition[]>;
  updateBundle(id:Id,components:Array<{variantId:Id;quantity:number}>):Promise<BundleDefinition>;
  disableBundle(id:Id):Promise<void>;
  adjustInventory(body: { storeId: Id; variantId: Id; delta: number; reason: string; note?: string; unitCostMinor?: Money;totalCostMinor?:Money }, idempotencyKey: Id): Promise<InventoryItem>;
  revalueInventory(body: { storeId: Id; variantId: Id; newUnitCostMinor: Money; reason: string }): Promise<InventoryItem>;
  createTransfer(body: { fromStoreId: Id; toStoreId: Id; lines: { variantId: Id; quantity: number }[] }, idempotencyKey: Id): Promise<Transfer>;
  receiveTransfer(id: Id): Promise<Transfer>;
  listTransfers(): Promise<Transfer[]>;
  uploadProductImage(productId: Id, file: File): Promise<Product>;
  /** Upload a receipt logo to organization media. Returns the asset id and a URL usable in <img>. */
  uploadLogo(file: File): Promise<{ id: Id; url: string }>;
  removeProductImage(productId: Id): Promise<Product>;
  listSuppliers(): Promise<Supplier[]>;
  createSupplier(body: { name: string; email?: string | null; phone?: string | null }): Promise<Supplier>;
  updateSupplier(id: Id, body: { name?: string; email?: string | null; phone?: string | null }): Promise<Supplier>;
  listPurchaseOrders(): Promise<PurchaseOrderSummary[]>;
  getPurchaseOrder(id: Id): Promise<PurchaseOrderDetail>;
  createPurchaseOrder(body: { storeId: Id; supplierId: Id; shippingCostMinor?: Money; otherCostMinor?: Money; landedAllocation?: LandedAllocationMethod; items: { variantId: Id; quantity: number; unitCostMinor: Money }[] }): Promise<PurchaseOrderDetail>;
  receivePurchaseOrder(id: Id, body: { items: { itemId: Id; quantity: number }[] }, idempotencyKey: Id): Promise<void>;
  listRegisterSessions(params?: { storeId?: Id; registerId?: Id; status?: 'open' | 'closed'; cursor?: string | null }): Promise<Page<RegisterSession>>;
  getSessionSummary(sessionId: Id): Promise<RegisterSession>;
  openCashDrawer(sessionId: Id, body: { reason: string; overrideToken?: string }): Promise<void>;
  listCashMovements(sessionId: Id, cursor?: string | null): Promise<Page<CashMovement>>;
  addCashMovement(sessionId: Id, body: { idempotencyKey: Id; amountMinor: Money; reason: string }): Promise<CashMovement>;
  openSession(body: { registerId: Id; openingCashMinor: Money }): Promise<RegisterSession>;
  activeSession(registerId: Id): Promise<RegisterSession | null>;
  closeSession(id: Id, body: { countedCashMinor: Money; notes?: string; idempotencyKey?: Id }): Promise<RegisterSession>;
  checkout(body: CheckoutBody): Promise<Receipt>;
  listOrders(params: OrderQuery): Promise<Order[]>;
  /** One server-filtered page of orders; pass the returned cursor for the next page. */
  listOrdersPage(params: OrderQuery & { cursor?: string | null; limit?: number }): Promise<{ rows: Order[]; cursor: string | null }>;
  getOrder(id: Id): Promise<Order>;
  getReceipt(orderId: Id): Promise<Receipt>;
  returnOrder(orderId: Id, body: ReturnBody): Promise<Order>;
  reportSummary(params: { storeId: Id; from: string; to: string }): Promise<ReportSummary>;
  reportProducts(params: { storeId: Id; from: string; to: string }): Promise<ProductReportRow[]>;
  reportCashiers(params: { storeId: Id; from: string; to: string }): Promise<CashierReportRow[]>;
  reportValuation(params?: { storeId?: Id; categoryId?: Id; search?: string }): Promise<ValuationSummary>;
  reportCategories(params: ReportRange): Promise<CategoryReportRow[]>;
  reportCustomers(params: ReportRange): Promise<CustomerReport>;
  reportTaxes(params: ReportRange): Promise<TaxReport>;
  reportCashUp(params: ReportRange): Promise<CashUpReport>;
  reportStockHealth(params: { storeId?: Id; days?: number }): Promise<StockHealth>;
  listSavedViews(scope: ViewScope): Promise<SavedView[]>;
  saveView(body: { scope: ViewScope; name: string; filters: ViewFilters }): Promise<SavedView>;
  deleteSavedView(id: Id): Promise<void>;
  listReportSchedules(): Promise<ReportSchedule[]>;
  createReportSchedule(body: { recipientEmail: string; frequency: 'daily' | 'weekly' | 'monthly'; weekday?: number | null; sendHour: number; storeId?: Id | null }): Promise<ReportSchedule>;
  setReportScheduleEnabled(id: Id, enabled: boolean): Promise<ReportSchedule>;
  deleteReportSchedule(id: Id): Promise<void>;
  listCustomers(search?: string): Promise<Customer[]>;
  getCustomer(id: Id): Promise<Customer>;
  createCustomer(body: { name: string; email?: string; phone?: string; notes?: string; taxId?: string }): Promise<Customer>;
  updateCustomer(id: Id, body: Partial<Pick<Customer, 'name' | 'email' | 'phone' | 'notes' | 'taxId'>>): Promise<Customer>;
  wooStatus(): Promise<WooStatus>;
  wooConnect(body: { siteUrl: string; consumerKey: string; consumerSecret: string }): Promise<WooStatus>;
  wooSync(): Promise<void>;
  wooEvents(): Promise<WooEvent[]>;
}

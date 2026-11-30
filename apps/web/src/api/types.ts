/**
 * Frontend view of the API v1 contract (docs/api-contract.md).
 *
 * PR-A owns the canonical Zod schemas in @storefront/contracts. Until those
 * land, these types document the response shapes the UI ASSUMES. Every assumption
 * that goes beyond docs/api-contract.md is listed in docs/handoffs/pr-b-contract-notes.md
 * so PR-A can confirm or change it. IDs are UUIDs, money is integer minor units.
 */
import type { StorefrontRole } from '@storefront/domain';

export type Id = string;
export type Money = number;
export type Page<T> = { data: T[]; page: { cursor: string | null } };
export type One<T> = { data: T };

export type User = { id: Id; email: string; name: string; emailVerified: boolean };
export type Organization = {
  id: Id; name: string; currency: string; locale: string;
  /** Default tax rate in basis points (assumed field). */
  defaultTaxRateBps?: number;
  taxInclusive?: boolean;
  receiptHeader?: string; receiptFooter?: string;
  /** Smallest cash denomination for cash rounding, minor units (assumed). 0/undefined = none. */
  cashRoundingMinor?: number;
  plan?: string;
};
export type Store = { id: Id; name: string; address?: string; timezone?: string; active: boolean };
export type Register = { id: Id; storeId: Id; name: string; active: boolean };
export type Me = {
  user: User;
  organization: Organization | null;
  role: StorefrontRole | null;
  stores: Store[];
  /** Per-session CSRF token (assumed to be returned by GET /auth/me). Held in memory only. */
  csrfToken?: string;
};
export type TeamMember = { id: Id; name: string; email: string; role: StorefrontRole; status: 'active' | 'invited' | 'disabled'; storeIds: Id[] };
export type Category = { id: Id; name: string };
export type Variant = {
  id: Id; productId: Id; name: string; sku: string; barcode?: string | null;
  priceMinor: Money; currency: string; taxRateBps?: number; taxMode?:'exclusive'|'inclusive'; trackStock: boolean; allowBackorder?: boolean;
};
export type Product = {
  id: Id; name: string; categoryId?: Id | null; description?: string; imageUrl?: string | null; active: boolean;
  /** Assumed: list/detail responses embed variants. */
  variants: Variant[];
};
export type InventoryItem = { variantId: Id; storeId: Id; onHand: number; lowStockThreshold?: number };
export type InventoryMovement = {
  id: Id; variantId: Id; storeId: Id; delta: number; reason: string; note?: string | null; actor?: string; createdAt: string; reference?: string | null;
};
export type TenderMethod = 'cash' | 'external_card' | 'manual_upi';
export type RegisterSession = {
  id: Id; registerId: Id; storeId: Id; openedAt: string; closedAt?: string | null; openingCashMinor: Money;
  /** Present when closed. */
  expectedCashMinor?: Money; countedCashMinor?: Money; varianceMinor?: Money;
  summary?: { orderCount: number; totalMinor: Money; byTender: { method: TenderMethod; amountMinor: Money }[]; cashSalesMinor?: Money; cashInMinor?: Money; cashOutMinor?: Money; cashRefundMinor?: Money; cashMovementCount?: number; closeAuditCount?: number; cashSnapshotDriftMinor?: Money };
};
export type OrderLine = { id: Id; variantId: Id; name: string; sku: string; quantity: number; unitPriceMinor: Money; discountMinor: Money; taxMinor: Money; totalMinor: Money; taxMode?:'exclusive'|'inclusive'; taxableMinor?:Money; returnedQuantity?: number };
export type Payment = { id: Id; method: TenderMethod; amountMinor: Money; changeMinor?: Money; reference?: string | null; confirmedBy?: 'cashier' | 'gateway'; attestedByUserId?:Id|null };
export type OrderStatus = 'completed' | 'partially_returned' | 'returned' | 'pending_payment' | 'voided';
export type Order = {
  id: Id; number: string; storeId: Id; registerSessionId?: Id; createdAt: string; status: OrderStatus; currency: string;
  subtotalMinor: Money; discountMinor: Money; taxMinor: Money; totalMinor: Money; customerId?: Id | null; customerName?: string | null;
  cashier?: string; lines: OrderLine[]; payments: Payment[];
};
export type Receipt = {
  order: Order;
  store: { name: string; address?: string };
  organization: { name: string; receiptHeader?: string; receiptFooter?: string };
  printedAt: string;
};
export type Customer = { id: Id; name: string; email?: string | null; phone?: string | null; notes?: string | null; createdAt: string; orderCount?: number; lifetimeMinor?: Money };
export type CheckoutBody = {
  registerSessionId: Id; idempotencyKey: Id;
  lines: { variantId: Id; quantity: number; discountMinor?: number }[];
  tender: { method: TenderMethod; amountMinor: Money; attestedByCashier?:boolean };
  /** Assumed optional extension: link a customer. UI only sends when set. */
  customerId?: Id;
};
export type ReturnBody = {
  idempotencyKey: Id; registerSessionId?: Id; attestedByCashier?:boolean; reason: string; restock: boolean;
  lines: { orderLineId: Id; quantity: number }[];
  refundTender: TenderMethod;
};
export type ReportSummary = {
  currency: string; grossSalesMinor: Money; netSalesMinor: Money; orderCount: number; averageOrderMinor: Money; refundsMinor: Money; taxMinor: Money;
  byTender: { method: TenderMethod; amountMinor: Money; count: number }[];
  byDay: { date: string; amountMinor: Money }[];
};
export type ProductReportRow = { variantId: Id; name: string; sku: string; quantity: number; revenueMinor: Money };
export type WooStatus = {
  connected: boolean; siteUrl?: string; lastSyncAt?: string | null; lastError?: string | null; pendingOutbox?: number;
  syncState?:'paused'|'active'|'degraded'|'quarantined';pendingMappings?:number;openConflicts?:number;
  fulfillmentStoreId?:string|null;lastErrorCode?:string|null;
  /** Assumed: server reports who owns each synced field. */
  fieldOwnership?: { price?: 'storefront' | 'woocommerce'; stock?: 'storefront' | 'woocommerce'; catalog?: 'storefront' | 'woocommerce' };
};
export type WooEvent = { id: Id; type: string; status: 'ok' | 'retrying' | 'failed'; at: string; message?: string | null; attempts?: number };
export type ImportPreview = {
  importId: Id; rows: { row: number; name: string; sku?: string; status: 'valid' | 'warning' | 'error'; messages: string[] }[];
  validCount: number; errorCount: number;
};

export type Transfer = { id: Id; fromStoreId: Id; toStoreId: Id; status: 'in_transit' | 'received'; lines: { variantId: Id; quantity: number }[]; createdAt: string; receivedAt?: string | null };
export type CashMovement = { id: Id; amountMinor: Money; reason: string; createdAt?: number; actorId?: Id; idempotencyKey?: Id | null };

export type PlanSummary = { plan: 'free' | 'pro' | 'business'; limits: { stores: number; registers: number; products: number }; usage: { stores: number; registers: number; products: number }; providerConnected: boolean };

export type Supplier = { id: Id; name: string; email?: string | null; phone?: string | null; createdAt?: string };
export type PurchaseOrderStatus = 'ordered' | 'partial' | 'received' | 'cancelled';
export type PurchaseOrderLine = { id: Id; variantId: Id; name?: string; quantity: number; receivedQuantity: number; unitCostMinor: Money };
export type PurchaseOrderSummary = { id: Id; storeId: Id; supplierId: Id; supplierName: string; status: PurchaseOrderStatus; createdAt: string };
export type PurchaseOrderDetail = { id: Id; storeId: Id; supplierId: Id; status: PurchaseOrderStatus; createdAt: string; items: PurchaseOrderLine[] };

export type ListParams = { cursor?: string | null; search?: string; categoryId?: string; storeId?: string; from?: string; to?: string };

export type RegisterBootstrap = { products: Product[] };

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
  createStore(body: { name: string; address?: string; timezone?: string }): Promise<Store>;
  updateStore(id: Id, body: Partial<Store>): Promise<Store>;
  listRegisters(): Promise<Register[]>;
  createRegister(body: { storeId: Id; name: string }): Promise<Register>;
  listTeam(): Promise<TeamMember[]>;
  inviteMember(body: { email: string; role: StorefrontRole; storeIds: Id[] }): Promise<TeamMember>;
  updateMember(id: Id, body: Partial<Pick<TeamMember, 'role' | 'status' | 'storeIds'>>): Promise<TeamMember>;
  listCategories(): Promise<Category[]>;
  createCategory(name: string): Promise<Category>;
  /** Loads every page. Used for the register cache and catalog screens. */
  listAllProducts(params?: { search?: string; categoryId?: string }): Promise<Product[]>;
  getProduct(id: Id): Promise<Product>;
  createProduct(body: { name: string; categoryId?: Id | null; description?: string; variants: Omit<Variant, 'id' | 'productId'>[] }): Promise<Product>;
  updateProduct(id: Id, body: Partial<Pick<Product, 'name' | 'categoryId' | 'description' | 'active'>>): Promise<Product>;
  createVariant(body: { productId: Id } & Omit<Variant, 'id' | 'productId'>): Promise<Variant>;
  updateVariant(id: Id, body: Partial<Pick<Variant, 'name' | 'sku' | 'barcode' | 'priceMinor' | 'taxRateBps' | 'taxMode' | 'trackStock'>>): Promise<Variant>;
  findVariantByCode(code: string): Promise<Variant | null>;
  previewImport(csv: string): Promise<ImportPreview>;
  commitImport(importId: Id): Promise<{ created: number }>;
  listInventory(storeId: Id): Promise<InventoryItem[]>;
  listMovements(storeId: Id, variantId?: Id): Promise<InventoryMovement[]>;
  adjustInventory(body: { storeId: Id; variantId: Id; delta: number; reason: string; note?: string }, idempotencyKey: Id): Promise<InventoryItem>;
  createTransfer(body: { fromStoreId: Id; toStoreId: Id; lines: { variantId: Id; quantity: number }[] }, idempotencyKey: Id): Promise<Transfer>;
  receiveTransfer(id: Id): Promise<Transfer>;
  listTransfers(): Promise<Transfer[]>;
  uploadProductImage(productId: Id, file: File): Promise<Product>;
  removeProductImage(productId: Id): Promise<Product>;
  listSuppliers(): Promise<Supplier[]>;
  createSupplier(body: { name: string; email?: string | null; phone?: string | null }): Promise<Supplier>;
  updateSupplier(id: Id, body: { name?: string; email?: string | null; phone?: string | null }): Promise<Supplier>;
  listPurchaseOrders(): Promise<PurchaseOrderSummary[]>;
  getPurchaseOrder(id: Id): Promise<PurchaseOrderDetail>;
  createPurchaseOrder(body: { storeId: Id; supplierId: Id; items: { variantId: Id; quantity: number; unitCostMinor: Money }[] }): Promise<PurchaseOrderDetail>;
  receivePurchaseOrder(id: Id, body: { items: { itemId: Id; quantity: number }[] }, idempotencyKey: Id): Promise<void>;
  listCashMovements(sessionId: Id, cursor?: string | null): Promise<Page<CashMovement>>;
  addCashMovement(sessionId: Id, body: { idempotencyKey: Id; amountMinor: Money; reason: string }): Promise<CashMovement>;
  openSession(body: { registerId: Id; openingCashMinor: Money }): Promise<RegisterSession>;
  activeSession(registerId: Id): Promise<RegisterSession | null>;
  closeSession(id: Id, body: { countedCashMinor: Money; notes?: string; idempotencyKey?: Id }): Promise<RegisterSession>;
  checkout(body: CheckoutBody): Promise<Receipt>;
  listOrders(params: { storeId: Id; from?: string; to?: string }): Promise<Order[]>;
  getOrder(id: Id): Promise<Order>;
  getReceipt(orderId: Id): Promise<Receipt>;
  returnOrder(orderId: Id, body: ReturnBody): Promise<Order>;
  reportSummary(params: { storeId: Id; from: string; to: string }): Promise<ReportSummary>;
  reportProducts(params: { storeId: Id; from: string; to: string }): Promise<ProductReportRow[]>;
  listCustomers(search?: string): Promise<Customer[]>;
  getCustomer(id: Id): Promise<Customer>;
  createCustomer(body: { name: string; email?: string; phone?: string }): Promise<Customer>;
  updateCustomer(id: Id, body: Partial<Pick<Customer, 'name' | 'email' | 'phone' | 'notes'>>): Promise<Customer>;
  wooStatus(): Promise<WooStatus>;
  wooConnect(body: { siteUrl: string; consumerKey: string; consumerSecret: string }): Promise<WooStatus>;
  wooSync(): Promise<void>;
  wooEvents(): Promise<WooEvent[]>;
}

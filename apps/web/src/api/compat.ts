/**
 * Compatibility boundary between the shipped Worker API and merchant view models.
 * The Worker is authoritative. Never synthesize a successful payment or stock mutation.
 * These normalizers keep older isolated demo fixtures working while accepting actual v1 responses.
 */
import type {
  Me, Organization, Store, Register, Product, Variant, InventoryItem,
  InventoryMovement, Customer, Order, Receipt, ReportSummary, ProductReportRow,
  RegisterSession, TeamMember, WooStatus, WooEvent, AuditLogEntry,
} from './types';
import type {
  AuthSession as ServerSession, ProductSummary as ServerProduct, Variant as ServerVariant,
  SaleOrderDetail, SaleOrderSummary, SalesSummary, StockBalance, AuditLogEntry as ServerAuditEntry,
  SaleTenderMethod,
} from '@storefront/contracts';

export function iso(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value * 1000).toISOString();
  return typeof value === 'string' ? value : new Date(0).toISOString();
}
export const activeStore = (s: { id: string; name: string; timezone?: string; address?: string | null; code?: string | null; active?: boolean | number }): Store =>
  ({ ...s, active: s.active === undefined ? true : Boolean(s.active) });
export const activeRegister = (r: { id: string; name: string; storeId: string; active?: boolean | number }): Register =>
  ({ ...r, active: r.active === undefined ? true : Boolean(r.active) });

export function normalizeMe(raw: Me | ServerSession, org?: Organization, stores: Store[] = []): Me {
  if ('user' in raw && raw.user) return raw as Me;
  const s = raw as ServerSession;
  const emailName = s.email.split('@')[0] ?? s.email;
  return {
    user: { id: s.id, email: s.email, name: emailName, emailVerified: !!s.emailVerified },
    organization: org ?? null, role: s.role, stores, csrfToken: s.csrfToken,
  };
}
export function normalizeVariant(raw: ServerVariant | Variant): Variant {
  return {
    id: raw.id, productId: raw.productId, name: raw.name, sku: raw.sku ?? '',
    barcode: raw.barcode ?? null, barcodeAliases: raw.barcodeAliases ?? [], priceMinor: raw.priceMinor, costMinor: raw.costMinor ?? 0, currency: raw.currency,
    unit: raw.unit ?? 'pcs', taxCode: raw.taxCode ?? null,
    taxRateBps: raw.taxRateBps ?? 0, taxMode: raw.taxMode ?? 'exclusive', trackStock: !!raw.trackStock,
    trackingMode:raw.trackingMode??'none',batchTracking:!!raw.batchTracking,measurementMode:raw.measurementMode??'unit',quantityScale:raw.quantityScale??1,priceBasisQuantity:raw.priceBasisQuantity??1,quantityStep:raw.quantityStep??1,scalePlu:raw.scalePlu??null,selectedQuantity:raw.selectedQuantity,isBundle:!!raw.isBundle,selectedSerialItem:raw.selectedSerialItem,
  };
}
/** Product photos are private, same-origin and authenticated: the browser sends the session cookie with the <img> request. */
export const mediaUrl = (assetId?: string | null): string | null => assetId ? '/api/v1/media/' + encodeURIComponent(assetId) : null;
/** The live API sends shopVisible/shopFeatured/shopDescription/shopSort; demo data has none, so they stay absent there. */
const shopFieldsOf = (raw: object): Pick<Product, 'shopVisible' | 'shopFeatured' | 'shopDescription' | 'shopSort'> => {
  const r = raw as { shopVisible?: unknown; shopFeatured?: unknown; shopDescription?: unknown; shopSort?: unknown };
  return {
    ...(typeof r.shopVisible === 'boolean' ? { shopVisible: r.shopVisible } : {}),
    ...(typeof r.shopFeatured === 'boolean' ? { shopFeatured: r.shopFeatured } : {}),
    ...(r.shopDescription !== undefined ? { shopDescription: typeof r.shopDescription === 'string' ? r.shopDescription : null } : {}),
    ...(r.shopSort !== undefined ? { shopSort: typeof r.shopSort === 'number' ? r.shopSort : null } : {}),
  };
};
export function normalizeProduct(raw: ServerProduct | (Product & { status?: string }), variants: Variant[] = []): Product {
  if ('variants' in raw && Array.isArray(raw.variants)) {
    return {
      ...raw,
      brand: raw.brand ?? null,
      description: raw.description ?? null,
      ...shopFieldsOf(raw),
      active: 'status' in raw && raw.status !== undefined ? raw.status === 'active' : raw.active,
      imageUrl: mediaUrl((raw as { imageAssetId?: string | null }).imageAssetId) ?? raw.imageUrl ?? null,
      variants: raw.variants.map(normalizeVariant),
    };
  }
  const p = raw as ServerProduct;
  const first = p.variantId && p.priceMinor !== null ? normalizeVariant({
    id: p.variantId, productId: p.id, name: p.variantName ?? p.name, sku: p.sku,
    barcode: p.barcode, priceMinor: p.priceMinor, costMinor: p.costMinor ?? 0, currency: p.currency ?? 'INR',
    unit: p.unit ?? 'pcs', taxCode: p.taxCode ?? null,
    taxRateBps: p.taxRateBps ?? 0, taxMode: p.taxMode ?? 'exclusive', trackStock: true,
  }) : null;
  return {
    id: p.id, name: p.name, categoryId: p.categoryId, brand: p.brand ?? null, description: p.description ?? null, active: p.status === 'active',
    ...shopFieldsOf(p),
    imageUrl: mediaUrl((p as { imageAssetId?: string | null }).imageAssetId),
    variants: variants.length ? variants : first ? [first] : [],
  };
}
export function normalizeInventory(raw: StockBalance | InventoryItem): InventoryItem {
  if ('onHand' in raw) return raw;
  return {
    variantId: raw.variantId,
    storeId: raw.storeId,
    onHand: raw.quantity,
    lowStockThreshold: raw.lowStockThreshold ?? 5,
    ...(raw.avgCostMinor !== undefined ? { avgCostMinor: raw.avgCostMinor } : {}),
    ...(raw.totalCostMinor !== undefined ? { totalCostMinor: raw.totalCostMinor } : {}),
    ...(raw.retailValueMinor !== undefined ? { retailValueMinor: raw.retailValueMinor } : {}),
  };
}
export function normalizeMovement(raw: InventoryMovement | {
  id: string; variantId: string; storeId: string; delta: number; reason: string; referenceId?: string | null;
  unitCostMinor?: number; costDeltaMinor?: number; createdAt: number | string;
}): InventoryMovement {
  return {
    ...raw,
    createdAt: iso(raw.createdAt),
    reference: 'referenceId' in raw ? raw.referenceId : ('reference' in raw ? raw.reference : null),
  };
}
export function normalizeCustomer(raw: Customer & { createdAt?: number | string }): Customer {
  return { ...raw, createdAt: iso(raw.createdAt) };
}
type ServerOrder = (SaleOrderSummary | SaleOrderDetail) & {
  loyaltyEarnedPoints?:number; loyaltyRedeemedPoints?:number; loyaltyBalance?:number;
  storeCreditAppliedMinor?:number; storeCreditBalanceMinor?:number;
  cashierId?: string; cashierEmail?: string | null; customerId?: string | null; customerName?: string | null; customerTaxId?: string | null;
  orderNumber?: string | null; roundingMinor?: number; paymentMethods?: SaleTenderMethod[];
  items?: Array<{ id: string; variantId: string | null; name: string; sku: string | null; imageUrl?: string | null; shortDescription?: string | null; quantity: number; unitPriceMinor: number; discountMinor: number; taxMinor: number; totalMinor: number; taxMode?: 'exclusive' | 'inclusive'; taxableMinor?: number; returnedQuantity?: number; bundleComponents?:Order['lines'][number]['bundleComponents']; quantityScale?:number;priceBasisQuantity?:number;unit?:string; batches?:Array<{id:string;batchNumber:string;quantity:number;returnedQuantity:number;expiryAt?:number|null}>; serials?:Array<{id:string;identifier:string;kind:'serial'|'imei';status:'in_stock'|'sold'|'returned'|'repair'|'retired';warrantyExpiresAt?:number|null}> }>;
  payments?: Array<{ id: string; method: SaleTenderMethod; amountMinor: number; changeMinor?: number; status: string; reference?: string | null; verification?: 'cashier_attested' | 'provider_verified'; attestedByUserId?: string | null }>;
};
export function normalizeOrder(raw: Order | ServerOrder): Order {
  if ('lines' in raw && Array.isArray(raw.lines)) {
    return { ...raw, number: raw.orderNumber || raw.number, createdAt: iso(raw.createdAt) };
  }
  const o = raw as ServerOrder;
  return {
    id: o.id,
    number: o.orderNumber || o.id.slice(0, 8).toUpperCase(),
    orderNumber: o.orderNumber ?? null,
    storeId: o.storeId,
    registerSessionId: o.registerSessionId ?? undefined,
    createdAt: iso(o.createdAt),
    status: o.status as Order['status'],
    currency: o.currency,
    subtotalMinor: o.subtotalMinor,
    discountMinor: o.discountMinor,
    taxMinor: o.taxMinor,
    roundingMinor: o.roundingMinor ?? 0,
    totalMinor: o.totalMinor,
    cashier: o.cashierEmail ?? o.cashierId,
    ...(o.loyaltyBalance!=null?{loyaltyBalance:o.loyaltyBalance,loyaltyRedeemedPoints:o.loyaltyRedeemedPoints,
      loyaltyEarnedPoints:o.loyaltyEarnedPoints,storeCreditBalanceMinor:o.storeCreditBalanceMinor,storeCreditAppliedMinor:o.storeCreditAppliedMinor}:{}),
    customerId: o.customerId ?? null,
    customerName: o.customerName ?? null,
    customerTaxId: o.customerTaxId ?? null,
    paymentMethods: o.paymentMethods,
    lines: (o.items ?? []).map((line) => ({
      id: line.id, variantId: line.variantId ?? '', name: line.name, sku: line.sku ?? '',
      ...(line.imageUrl ? { imageUrl: line.imageUrl } : {}), ...(line.shortDescription ? { shortDescription: line.shortDescription } : {}),
      quantity: line.quantity, unitPriceMinor: line.unitPriceMinor, discountMinor: line.discountMinor,
      taxMinor: line.taxMinor, totalMinor: line.totalMinor, taxMode: line.taxMode ?? 'exclusive',
      taxableMinor: line.taxableMinor, returnedQuantity: line.returnedQuantity ?? 0,
      quantityScale:line.quantityScale??1,priceBasisQuantity:line.priceBasisQuantity??1,unit:line.unit??'pcs',
      batches:line.batches?.map(b=>({...b,expiryAt:b.expiryAt?iso(b.expiryAt):null})),
      serials:line.serials?.map(s=>({...s,warrantyExpiresAt:s.warrantyExpiresAt?iso(s.warrantyExpiresAt):null})),
      bundleComponents:line.bundleComponents,
    })),
    payments: (o.payments ?? []).map((pay) => ({
      id: pay.id, method: pay.method, amountMinor: pay.amountMinor, changeMinor: pay.changeMinor ?? 0,
      reference: pay.reference ?? null,
      confirmedBy: pay.verification === 'provider_verified' ? 'gateway' as const : 'cashier' as const,
      attestedByUserId: pay.attestedByUserId ?? null,
    })),
  };
}
export function normalizeReceipt(raw: Receipt | { order: Order | ServerOrder; store: Receipt['store']; organization: Receipt['organization']; printedAt?: string }): Receipt {
  return { ...raw, order: normalizeOrder(raw.order), printedAt: raw.printedAt ?? new Date().toISOString() };
}
export function normalizeSummary(raw: ReportSummary | SalesSummary, currency: string): ReportSummary {
  if ('currency' in raw) return raw;
  return {
    currency,
    orderCount: raw.orderCount,
    grossSalesMinor: raw.grossSalesMinor,
    netSalesMinor: raw.netSalesMinor,
    refundsMinor: raw.refundedMinor,
    taxMinor: raw.taxMinor,
    netTaxMinor: raw.netTaxMinor,
    netRevenueExclTaxMinor: raw.netRevenueExclTaxMinor ?? (raw.netSalesMinor - (raw.netTaxMinor ?? raw.taxMinor)),
    grossCogsMinor: raw.grossCogsMinor ?? raw.cogsMinor ?? 0,
    restockedCogsMinor: raw.restockedCogsMinor ?? 0,
    netCogsMinor: raw.netCogsMinor ?? raw.cogsMinor ?? 0,
    cogsMinor: raw.netCogsMinor ?? raw.cogsMinor ?? 0,
    grossProfitMinor: raw.grossProfitMinor ?? raw.grossMarginMinor ?? (raw.netSalesMinor - (raw.cogsMinor ?? 0)),
    grossMarginMinor: raw.grossProfitMinor ?? raw.grossMarginMinor ?? (raw.netSalesMinor - (raw.cogsMinor ?? 0)),
    grossMarginBps: raw.grossMarginBps ?? 0,
    shrinkageMinor: raw.shrinkageMinor ?? 0,
    averageOrderMinor: raw.orderCount ? Math.round(raw.grossSalesMinor / raw.orderCount) : 0,
    discountMinor: (raw as { discountMinor?: number }).discountMinor,
    refundCount: (raw as { refundCount?: number }).refundCount,
    byTender: raw.byTender ?? [],
    byDay: raw.byDay ?? [],
  };
}
export function normalizeProductReport(raw: ProductReportRow | {
  variantId: string; name: string; sku?: string; unitsSold: number; grossSalesMinor: number;
  cogsMinor?: number; grossProfitMinor?: number; marginBps?: number;
}): ProductReportRow {
  if ('quantity' in raw) return raw;
  return {
    variantId: raw.variantId, name: raw.name, sku: raw.sku ?? '', quantity: raw.unitsSold, revenueMinor: raw.grossSalesMinor,
    cogsMinor: raw.cogsMinor ?? 0, grossProfitMinor: raw.grossProfitMinor ?? raw.grossSalesMinor, marginBps: raw.marginBps ?? 0,
  };
}
export function normalizeSession(raw: RegisterSession & {
  openedAt: number | string; closedAt?: number | string | null;
  closingCashMinor?: number | null; expectedCashAtCloseMinor?: number | null; cashVarianceAtCloseMinor?: number | null;
}): RegisterSession {
  return {
    ...raw,
    openedAt: iso(raw.openedAt),
    closedAt: raw.closedAt == null ? raw.closedAt : iso(raw.closedAt),
    countedCashMinor: raw.countedCashMinor ?? raw.closingCashMinor ?? undefined,
    expectedCashMinor: raw.expectedCashMinor ?? raw.expectedCashAtCloseMinor ?? undefined,
    varianceMinor: raw.varianceMinor ?? raw.cashVarianceAtCloseMinor ?? undefined,
  };
}
export function normalizeMember(raw: TeamMember | { id: string; email: string; role: TeamMember['role']; status?: TeamMember['status']; storeIds?: string[]; hasPin?: boolean }): TeamMember {
  const emailName = raw.email.split('@')[0] ?? raw.email;
  return {
    id: raw.id,
    email: raw.email,
    name: 'name' in raw && raw.name ? raw.name : emailName,
    role: raw.role,
    status: raw.status ?? 'active',
    storeIds: raw.storeIds ?? [],
    hasPin: raw.hasPin ?? false,
  };
}
export function normalizeAudit(raw: AuditLogEntry | ServerAuditEntry): AuditLogEntry {
  return { ...raw, createdAt: iso(raw.createdAt) };
}
export function normalizeWoo(raw: WooStatus | {
  id: string; status: string; siteUrl: string; lastSyncAt: number | null; pendingWebhookEvents: number;
  syncState?: 'paused' | 'active' | 'degraded' | 'quarantined'; pendingOutbox?: number;
  pendingMappings?: number; openConflicts?: number; fulfillmentStoreId?: string | null; lastErrorCode?: string | null;
  fieldOwnership?: { catalog: 'woocommerce'; physicalStock: 'storefront' };
} | null): WooStatus {
  if (!raw) return { connected: false };
  if ('connected' in raw) return raw;
  return {
    connected: raw.status === 'connected', siteUrl: raw.siteUrl, lastSyncAt: raw.lastSyncAt ? iso(raw.lastSyncAt) : null,
    pendingOutbox: raw.pendingOutbox ?? raw.pendingWebhookEvents,
    syncState: raw.syncState, pendingMappings: raw.pendingMappings, openConflicts: raw.openConflicts,
    fulfillmentStoreId: raw.fulfillmentStoreId, lastErrorCode: raw.lastErrorCode,
    fieldOwnership: raw.fieldOwnership ? { catalog: raw.fieldOwnership.catalog, stock: raw.fieldOwnership.physicalStock } : undefined,
  };
}
export function normalizeWooEvent(raw: WooEvent | { id: string; eventType: string; createdAt: number; processedAt: number | null; failure: string | null }): WooEvent {
  if ('type' in raw) return raw;
  return {
    id: raw.id, type: raw.eventType, status: raw.failure ? 'failed' : raw.processedAt ? 'ok' : 'retrying',
    at: iso(raw.createdAt), message: raw.failure,
  };
}

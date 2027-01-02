import { integer, sqliteTable, text, primaryKey, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

/** Tenant scope is enforced by application authorization AND every tenant query. */
export const organizations = sqliteTable('organizations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull().default('INR'),
  defaultTaxRateBps: integer('default_tax_rate_bps').notNull().default(0),
  taxInclusive: integer('tax_inclusive', { mode: 'boolean' }).notNull().default(false),
  cashRoundingMinor: integer('cash_rounding_minor').notNull().default(0),
  loyaltyJson: text('loyalty_json'),
  receiptTemplate: text('receipt_template'),
  receiptHeader: text('receipt_header'),
  receiptFooter: text('receipt_footer'),
  taxId: text('tax_id'),
  fiscalYearStartMonth: integer('fiscal_year_start_month').notNull().default(4),
  createdAt: integer('created_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  createdAt: integer('created_at').notNull(),
  emailVerifiedAt: integer('email_verified_at'),
});

export const memberships = sqliteTable('memberships', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id),
  role: text('role').notNull(),
  status: text('status').notNull().default('active'),
  pinHash: text('pin_hash'),
}, (t) => [primaryKey({ columns: [t.organizationId, t.userId] })]);

export const membershipStores = sqliteTable('membership_stores', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id),
  storeId: text('store_id').notNull().references(() => stores.id),
}, (t) => [primaryKey({ columns: [t.organizationId, t.userId, t.storeId] })]);

export const stores = sqliteTable('stores', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  website: text('website'),
  code: text('code'),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('stores_organization_idx').on(t.organizationId)]);

export const registers = sqliteTable('registers', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  name: text('name').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
}, (t) => [index('registers_store_idx').on(t.storeId)]);

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
}, (t) => [index('categories_org_idx').on(t.organizationId)]);

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  categoryId: text('category_id').references(() => categories.id),
  name: text('name').notNull(),
  description: text('description'),
  brand: text('brand'),
  status: text('status').notNull().default('active'),
  imageAssetId: text('image_asset_id'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('products_org_idx').on(t.organizationId)]);

export const variants = sqliteTable('variants', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  productId: text('product_id').notNull().references(() => products.id),
  sku: text('sku'),
  barcode: text('barcode'),
  name: text('name').notNull(),
  unit: text('unit').notNull().default('pcs'),
  taxCode: text('tax_code'),
  priceMinor: integer('price_minor').notNull(),
  costMinor: integer('cost_minor').notNull().default(0),
  taxRateBps: integer('tax_rate_bps').notNull().default(0),
  taxMode: text('tax_mode').notNull().default('exclusive'),
  currency: text('currency').notNull().default('INR'),
  trackStock: integer('track_stock', { mode: 'boolean' }).notNull().default(true),
}, (t) => [index('variants_org_idx').on(t.organizationId), uniqueIndex('variants_org_sku_unique').on(t.organizationId, t.sku)]);

export const stockBalances = sqliteTable('stock_balances', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull().default(0),
  version: integer('version').notNull().default(0),
  lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
  totalCostMinor: integer('total_cost_minor').notNull().default(0),
  avgCostMinor: integer('avg_cost_minor').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.organizationId, t.storeId, t.variantId] })]);

export const stockMovements = sqliteTable('stock_movements', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  delta: integer('delta').notNull(),
  reason: text('reason').notNull(),
  referenceId: text('reference_id'),
  unitCostMinor: integer('unit_cost_minor').notNull().default(0),
  costDeltaMinor: integer('cost_delta_minor').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, (t) => [
  index('stock_movements_org_created_idx').on(t.organizationId, t.createdAt),
  index('stock_movements_org_reason_created_idx').on(t.organizationId, t.reason, t.createdAt),
]);

export const registerSessions = sqliteTable('register_sessions', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  registerId: text('register_id').notNull().references(() => registers.id),
  openedBy: text('opened_by').notNull().references(() => users.id),
  openedAt: integer('opened_at').notNull(),
  closedAt: integer('closed_at'),
  openingCashMinor: integer('opening_cash_minor').notNull().default(0),
  closingCashMinor: integer('closing_cash_minor'),
  expectedCashAtCloseMinor: integer('expected_cash_at_close_minor'),
  cashVarianceAtCloseMinor: integer('cash_variance_at_close_minor'),
  closedBy: text('closed_by').references(() => users.id),
  closeRequestKey: text('close_request_key'),
  closeRequestHash: text('close_request_hash'),
  closeNotes: text('close_notes'),
}, (t) => [index('sessions_register_idx').on(t.registerId)]);

export const storeCounters = sqliteTable('store_counters', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  fiscalYearCode: text('fiscal_year_code').notNull(),
  nextSeq: integer('next_seq').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.organizationId, t.storeId, t.fiscalYearCode] })]);

export const orders = sqliteTable('orders', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  registerSessionId: text('register_session_id').references(() => registerSessions.id),
  cashierId: text('cashier_id').notNull().references(() => users.id),
  customerId: text('customer_id').references(() => customers.id),
  orderNumber: text('order_number'),
  fiscalYearCode: text('fiscal_year_code'),
  status: text('status').notNull(),
  currency: text('currency').notNull(),
  subtotalMinor: integer('subtotal_minor').notNull(),
  discountMinor: integer('discount_minor').notNull(),
  taxMinor: integer('tax_minor').notNull(),
  roundingMinor: integer('rounding_minor').notNull().default(0),
  totalMinor: integer('total_minor').notNull(),
  costTotalMinor: integer('cost_total_minor').notNull().default(0),
  overrideActorId: text('override_actor_id').references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('orders_org_created_idx').on(t.organizationId, t.createdAt)]);

export const orderItems = sqliteTable('order_items', {
  earnedPoints: integer('earned_points').notNull().default(0),
  redeemedPoints: integer('redeemed_points').notNull().default(0),
  loyaltyDiscountMinor: integer('loyalty_discount_minor').notNull().default(0),
  id: text('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => orders.id),
  variantId: text('variant_id').references(() => variants.id),
  nameSnapshot: text('name_snapshot').notNull(),
  skuSnapshot: text('sku_snapshot'),
  quantity: integer('quantity').notNull(),
  unitPriceMinor: integer('unit_price_minor').notNull(),
  discountMinor: integer('discount_minor').notNull(),
  taxMinor: integer('tax_minor').notNull(),
  totalMinor: integer('total_minor').notNull(),
  taxMode: text('tax_mode').notNull().default('exclusive'),
  taxableMinor: integer('taxable_minor').notNull().default(0),
  costMinorSnapshot: integer('cost_minor_snapshot').notNull().default(0),
  cogsTotalMinor: integer('cogs_total_minor').notNull().default(0),
}, (t) => [index('order_items_order_idx').on(t.orderId)]);

export const orderPayments = sqliteTable('order_payments', {
  id: text('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => orders.id),
  method: text('method').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  changeMinor: integer('change_minor').notNull().default(0),
  status: text('status').notNull(),
  reference: text('reference'),
  verification: text('verification').notNull().default('cashier_attested'),
  attestedByUserId: text('attested_by_user_id').references(() => users.id),
}, (t) => [index('order_payments_order_idx').on(t.orderId)]);

export const idempotencyKeys = sqliteTable('idempotency_keys', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  key: text('key').notNull(),
  requestHash: text('request_hash').notNull(),
  response: text('response').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.organizationId, t.key] })]);

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  actorId: text('actor_id').references(() => users.id),
  action: text('action').notNull(),
  targetId: text('target_id'),
  detailJson: text('detail_json'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('audit_org_created_idx').on(t.organizationId, t.createdAt)]);

export const integrationConnections = sqliteTable('integration_connections', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  provider: text('provider').notNull(),
  state: text('state').notNull(),
  configJson: text('config_json').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('integrations_org_idx').on(t.organizationId)]);

export const syncOutbox = sqliteTable('sync_outbox', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  eventType: text('event_type').notNull(),
  payloadJson: text('payload_json').notNull(),
  attempts: integer('attempts').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  processedAt: integer('processed_at'),
}, (t) => [index('outbox_pending_idx').on(t.processedAt, t.createdAt)]);

export const authSessions = sqliteTable('auth_sessions', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: text('user_id').notNull().references(() => users.id),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  csrfToken: text('csrf_token').notNull(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  revokedAt: integer('revoked_at'),
}, (t) => [index('auth_sessions_user_idx').on(t.userId, t.expiresAt), index('auth_sessions_org_idx').on(t.organizationId, t.expiresAt)]);

export const authAttempts = sqliteTable('auth_attempts', {
  key: text('key').primaryKey(),
  attempts: integer('attempts').notNull().default(0),
  windowStart: integer('window_start').notNull(),
});

export const overrideTokens = sqliteTable('override_tokens', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  managerId: text('manager_id').notNull().references(() => users.id),
  action: text('action').notNull(),
  registerSessionId: text('register_session_id').references(() => registerSessions.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('override_tokens_org_idx').on(t.organizationId, t.expiresAt)]);

export const customers = sqliteTable('customers', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  notes: text('notes'),
  taxId: text('tax_id'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('customers_org_idx').on(t.organizationId, t.createdAt)]);

export const cashMovements = sqliteTable('cash_movements', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  registerSessionId: text('register_session_id').notNull().references(() => registerSessions.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  amountMinor: integer('amount_minor').notNull(),
  reason: text('reason').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('cash_movements_session_idx').on(t.registerSessionId)]);

export const cashMovementRequestKeys = sqliteTable('cash_movement_request_keys', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  requestKey: text('request_key').notNull(),
  registerSessionId: text('register_session_id').notNull().references(() => registerSessions.id),
  requestHash: text('request_hash').notNull(),
  movementId: text('movement_id').notNull().references(() => cashMovements.id),
  responseJson: text('response_json').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.organizationId, t.requestKey] })]);

export const refunds = sqliteTable('refunds', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  orderId: text('order_id').notNull().references(() => orders.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  amountMinor: integer('amount_minor').notNull(),
  reason: text('reason').notNull(),
  method: text('method').notNull(),
  cashSessionId: text('cash_session_id').references(() => registerSessions.id),
  cogsReversedMinor: integer('cogs_reversed_minor').notNull().default(0),
  roundingMinor:integer('rounding_minor').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('refunds_order_idx').on(t.organizationId, t.orderId)]);

export const refundPayouts = sqliteTable('refund_payouts', {
 refundId:text('refund_id').notNull().references(()=>refunds.id),method:text('method').notNull(),amountMinor:integer('amount_minor').notNull(),
},t=>[primaryKey({columns:[t.refundId,t.method]})]);

export const refundItems = sqliteTable('refund_items', {
  id: text('id').primaryKey(),
  refundId: text('refund_id').notNull().references(() => refunds.id),
  orderItemId: text('order_item_id').notNull().references(() => orderItems.id),
  quantity: integer('quantity').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  taxMinor: integer('tax_minor').notNull().default(0),
  restock: integer('restock', { mode: 'boolean' }).notNull().default(false),
  returnedBefore: integer('returned_before').notNull().default(0),
  cogsMinor: integer('cogs_minor').notNull().default(0),
});

export const returnedQuantities = sqliteTable('returned_quantities', {
  orderItemId: text('order_item_id').primaryKey().references(() => orderItems.id),
  quantity: integer('quantity').notNull().default(0),
});

export const transfers = sqliteTable('transfers', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  fromStoreId: text('from_store_id').notNull().references(() => stores.id),
  toStoreId: text('to_store_id').notNull().references(() => stores.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull(),
  status: text('status').notNull(),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
  receivedAt: integer('received_at'),
}, (t) => [index('transfers_org_idx').on(t.organizationId, t.createdAt)]);

export const transferLines = sqliteTable('transfer_lines', {
  id: text('id').primaryKey(),
  transferId: text('transfer_id').notNull().references(() => transfers.id),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull(),
  unitCostMinor: integer('unit_cost_minor').notNull().default(0),
  totalCostMinor: integer('total_cost_minor').notNull().default(0),
}, (t) => [index('transfer_lines_transfer_idx').on(t.organizationId, t.transferId)]);

export const syncInbox = sqliteTable('sync_inbox', {
  id: text('id').primaryKey(),
  connectionId: text('connection_id').notNull().references(() => integrationConnections.id),
  eventType: text('event_type').notNull(),
  payloadJson: text('payload_json').notNull(),
  createdAt: integer('created_at').notNull(),
  processedAt: integer('processed_at'),
  failure: text('failure'),
}, (t) => [index('sync_inbox_connection_idx').on(t.connectionId, t.createdAt)]);

export const externalMappings = sqliteTable('external_mappings', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  connectionId: text('connection_id').notNull().references(() => integrationConnections.id),
  externalType: text('external_type').notNull(),
  externalId: text('external_id').notNull(),
  localId: text('local_id').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => [
  uniqueIndex('external_mapping_conn_unique').on(t.connectionId, t.externalType, t.externalId),
  index('external_mappings_local_idx').on(t.organizationId, t.localId),
]);

export const planEntitlements = sqliteTable('plan_entitlements', {
  organizationId: text('organization_id').primaryKey().references(() => organizations.id),
  plan: text('plan').notNull().default('free'),
  maxStores: integer('max_stores').notNull().default(1),
  maxRegisters: integer('max_registers').notNull().default(1),
  maxProducts: integer('max_products').notNull().default(500),
  createdAt: integer('created_at').notNull(),
});

export const mediaAssets = sqliteTable('media_assets', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  objectKey: text('object_key').notNull().unique(),
  contentType: text('content_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  checksum: text('checksum').notNull(),
  uploadedBy: text('uploaded_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('media_assets_org_idx').on(t.organizationId, t.createdAt)]);

export const emailTokens = sqliteTable('email_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  kind: text('kind').notNull(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  usedAt: integer('used_at'),
}, (t) => [index('email_tokens_user_idx').on(t.userId, t.kind, t.expiresAt)]);

export const teamInvitations = sqliteTable('team_invitations', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  inviterId: text('inviter_id').notNull().references(() => users.id),
  email: text('email').notNull(),
  role: text('role').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  acceptedAt: integer('accepted_at'),
}, (t) => [index('team_invitations_org_idx').on(t.organizationId, t.createdAt)]);

export const onlineOrders = sqliteTable('online_orders', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  connectionId: text('connection_id').notNull().references(() => integrationConnections.id),
  externalOrderId: text('external_order_id').notNull(),
  fulfillmentStoreId: text('fulfillment_store_id').references(() => stores.id),
  status: text('status').notNull(),
  currency: text('currency').notNull(),
  totalMinor: integer('total_minor').notNull().default(0),
  stockState: text('stock_state').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => [
  index('online_orders_conn_idx').on(t.connectionId, t.createdAt),
  uniqueIndex('online_orders_external_unique').on(t.connectionId, t.externalOrderId),
]);

export const suppliers = sqliteTable('suppliers', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
  email: text('email'),
  phone: text('phone'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('suppliers_org_idx').on(t.organizationId, t.name)]);

export const purchaseOrders = sqliteTable('purchase_orders', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  supplierId: text('supplier_id').notNull().references(() => suppliers.id),
  status: text('status').notNull(),
  shippingCostMinor: integer('shipping_cost_minor').notNull().default(0),
  otherCostMinor: integer('other_cost_minor').notNull().default(0),
  landedAllocation: text('landed_allocation').notNull().default('by_value'),
  createdBy: text('created_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
}, (t) => [index('purchase_orders_org_idx').on(t.organizationId, t.createdAt)]);

export const purchaseOrderItems = sqliteTable('purchase_order_items', {
  id: text('id').primaryKey(),
  purchaseOrderId: text('purchase_order_id').notNull().references(() => purchaseOrders.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull(),
  receivedQuantity: integer('received_quantity').notNull().default(0),
  unitCostMinor: integer('unit_cost_minor').notNull(),
}, (t) => [
  index('purchase_order_items_po_idx').on(t.purchaseOrderId),
  uniqueIndex('purchase_order_items_variant_unique').on(t.purchaseOrderId, t.variantId),
]);

export const purchaseReceipts = sqliteTable('purchase_receipts', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  purchaseOrderId: text('purchase_order_id').notNull().references(() => purchaseOrders.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  idempotencyKey: text('idempotency_key').notNull(),
  requestHash: text('request_hash').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [
  index('purchase_receipts_order_idx').on(t.purchaseOrderId),
  uniqueIndex('purchase_receipts_idem_unique').on(t.organizationId, t.idempotencyKey),
]);

export const purchaseReceiptItems = sqliteTable('purchase_receipt_items', {
  id: text('id').primaryKey(),
  receiptId: text('receipt_id').notNull().references(() => purchaseReceipts.id),
  purchaseOrderItemId: text('purchase_order_item_id').notNull().references(() => purchaseOrderItems.id),
  quantity: integer('quantity').notNull(),
  unitCostMinor: integer('unit_cost_minor').notNull().default(0),
  totalCostMinor: integer('total_cost_minor').notNull().default(0),
});

export const offlineRecoveryReviews = sqliteTable('offline_recovery_reviews', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  registerSessionId: text('register_session_id').notNull().references(() => registerSessions.id),
  requestKey: text('request_key').notNull(),
  resolution: text('resolution').notNull(),
  relatedOrderId: text('related_order_id').references(() => orders.id),
  reviewNote: text('review_note').notNull(),
  actorId: text('actor_id').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
});

export const checkoutKeyFences = sqliteTable('checkout_key_fences', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  requestKey: text('request_key').notNull(),
  kind: text('kind').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [primaryKey({ columns: [t.organizationId, t.requestKey] })]);

export const walletEvents = sqliteTable('wallet_events', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  customerId: text('customer_id').notNull().references(() => customers.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  actorId: text('actor_id').notNull().references(() => users.id),
  revision: integer('revision').notNull(),
  kind: text('kind', {enum:['adjust','sale','return']}).notNull(),
  orderId: text('order_id').references(() => orders.id),
  refundId: text('refund_id').references(() => refunds.id),
  creditDelta: integer('credit_delta').notNull(),
  pointsDelta: integer('points_delta').notNull(),
  creditAfter: integer('credit_after').notNull(),
  pointsAfter: integer('points_after').notNull(),
  requestKey: text('request_key').notNull(),
  requestHash: text('request_hash').notNull(),
  reason: text('reason').notNull(),
  detailJson: text('detail_json').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [
  uniqueIndex('wallet_revision').on(t.organizationId, t.customerId, t.revision),
  uniqueIndex('wallet_request').on(t.organizationId, t.kind, t.requestKey),
  index('wallet_history').on(t.organizationId, t.createdAt, t.customerId),
]);

import { integer, sqliteTable, text, primaryKey, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

/** Tenant scope is enforced by application authorization AND every tenant query. */
export const organizations = sqliteTable('organizations', {
  id: text('id').primaryKey(), name: text('name').notNull(),
  currency: text('currency').notNull().default('INR'),
  createdAt: integer('created_at').notNull(),
});
export const users = sqliteTable('users', {
  id: text('id').primaryKey(), email: text('email').notNull().unique(),
  passwordHash: text('password_hash'), createdAt: integer('created_at').notNull(),
});
export const memberships = sqliteTable('memberships', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  userId: text('user_id').notNull().references(() => users.id),
  role: text('role').notNull(),
}, (t) => [primaryKey({ columns: [t.organizationId,t.userId] })]);
export const stores = sqliteTable('stores', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(), timezone: text('timezone').notNull().default('Asia/Kolkata'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('stores_organization_idx').on(t.organizationId)]);
export const registers = sqliteTable('registers', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id), name: text('name').notNull(),
}, (t) => [index('registers_store_idx').on(t.storeId)]);
export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  name: text('name').notNull(),
}, (t) => [index('categories_org_idx').on(t.organizationId)]);
export const products = sqliteTable('products', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  categoryId: text('category_id').references(() => categories.id),
  name: text('name').notNull(), status: text('status').notNull().default('active'),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('products_org_idx').on(t.organizationId)]);
export const variants = sqliteTable('variants', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  productId: text('product_id').notNull().references(() => products.id),
  sku: text('sku'), barcode: text('barcode'), name: text('name').notNull(),
  priceMinor: integer('price_minor').notNull(), costMinor: integer('cost_minor').notNull().default(0),
  currency: text('currency').notNull().default('INR'), trackStock: integer('track_stock', { mode:'boolean' }).notNull().default(true),
}, (t) => [index('variants_org_idx').on(t.organizationId), uniqueIndex('variants_org_sku_unique').on(t.organizationId,t.sku)]);
export const stockBalances = sqliteTable('stock_balances', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  quantity: integer('quantity').notNull().default(0), version: integer('version').notNull().default(0),
}, (t) => [primaryKey({ columns:[t.organizationId,t.storeId,t.variantId] })]);
export const stockMovements = sqliteTable('stock_movements', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  variantId: text('variant_id').notNull().references(() => variants.id),
  delta: integer('delta').notNull(), reason: text('reason').notNull(),
  referenceId: text('reference_id'), createdAt: integer('created_at').notNull(),
}, (t) => [index('stock_movements_org_created_idx').on(t.organizationId,t.createdAt)]);
export const registerSessions = sqliteTable('register_sessions', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  registerId: text('register_id').notNull().references(() => registers.id),
  openedBy: text('opened_by').notNull().references(() => users.id),
  openedAt: integer('opened_at').notNull(), closedAt: integer('closed_at'),
  openingCashMinor: integer('opening_cash_minor').notNull().default(0),
  closingCashMinor: integer('closing_cash_minor'),
}, (t) => [index('sessions_register_idx').on(t.registerId)]);
export const orders = sqliteTable('orders', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  storeId: text('store_id').notNull().references(() => stores.id),
  registerSessionId: text('register_session_id').references(() => registerSessions.id),
  cashierId: text('cashier_id').notNull().references(() => users.id),
  status: text('status').notNull(), currency: text('currency').notNull(),
  subtotalMinor: integer('subtotal_minor').notNull(), discountMinor: integer('discount_minor').notNull(),
  taxMinor: integer('tax_minor').notNull(), totalMinor: integer('total_minor').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => [index('orders_org_created_idx').on(t.organizationId,t.createdAt)]);
export const orderItems = sqliteTable('order_items', {
  id: text('id').primaryKey(), orderId: text('order_id').notNull().references(() => orders.id),
  variantId: text('variant_id').references(() => variants.id),
  nameSnapshot: text('name_snapshot').notNull(), skuSnapshot: text('sku_snapshot'),
  quantity: integer('quantity').notNull(), unitPriceMinor: integer('unit_price_minor').notNull(),
  discountMinor: integer('discount_minor').notNull(), taxMinor: integer('tax_minor').notNull(),
  totalMinor: integer('total_minor').notNull(),
}, (t) => [index('order_items_order_idx').on(t.orderId)]);
export const orderPayments = sqliteTable('order_payments', {
  id: text('id').primaryKey(), orderId: text('order_id').notNull().references(() => orders.id),
  method: text('method').notNull(), amountMinor: integer('amount_minor').notNull(),
  status: text('status').notNull(), reference: text('reference'),
}, (t) => [index('order_payments_order_idx').on(t.orderId)]);
export const idempotencyKeys = sqliteTable('idempotency_keys', {
  organizationId: text('organization_id').notNull().references(() => organizations.id),
  key: text('key').notNull(), requestHash: text('request_hash').notNull(),
  response: text('response').notNull(), createdAt: integer('created_at').notNull(),
}, (t) => [primaryKey({ columns:[t.organizationId,t.key] })]);
export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  actorId: text('actor_id').references(() => users.id), action: text('action').notNull(),
  targetId: text('target_id'), detailJson: text('detail_json'), createdAt: integer('created_at').notNull(),
}, (t) => [index('audit_org_created_idx').on(t.organizationId,t.createdAt)]);
export const integrationConnections = sqliteTable('integration_connections', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  provider: text('provider').notNull(), state: text('state').notNull(),
  configJson: text('config_json').notNull(), createdAt: integer('created_at').notNull(),
}, (t) => [index('integrations_org_idx').on(t.organizationId)]);
export const syncOutbox = sqliteTable('sync_outbox', {
  id: text('id').primaryKey(), organizationId: text('organization_id').notNull().references(() => organizations.id),
  eventType: text('event_type').notNull(), payloadJson: text('payload_json').notNull(),
  attempts: integer('attempts').notNull().default(0), createdAt: integer('created_at').notNull(),
  processedAt: integer('processed_at'),
}, (t) => [index('outbox_pending_idx').on(t.processedAt,t.createdAt)]);

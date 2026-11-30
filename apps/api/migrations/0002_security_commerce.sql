-- Auth, tenant-safe catalogs, stock and returns. Run after 0001_core.sql.
CREATE TABLE IF NOT EXISTS auth_sessions (
 id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
 organization_id TEXT NOT NULL REFERENCES organizations(id), csrf_token TEXT NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id,expires_at);
CREATE INDEX IF NOT EXISTS auth_sessions_org_idx ON auth_sessions(organization_id,expires_at);
CREATE TABLE IF NOT EXISTS auth_attempts (
 key TEXT PRIMARY KEY, attempts INTEGER NOT NULL DEFAULT 0, window_start INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 name TEXT NOT NULL, email TEXT, phone TEXT, notes TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS customers_org_idx ON customers(organization_id,created_at);
CREATE TABLE IF NOT EXISTS cash_movements (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 register_session_id TEXT NOT NULL REFERENCES register_sessions(id),
 actor_id TEXT NOT NULL REFERENCES users(id), amount_minor INTEGER NOT NULL,
 reason TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cash_movements_session_idx ON cash_movements(register_session_id);
CREATE TABLE IF NOT EXISTS refunds (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 order_id TEXT NOT NULL REFERENCES orders(id), actor_id TEXT NOT NULL REFERENCES users(id),
 amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0), reason TEXT NOT NULL,
 method TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS refunds_order_idx ON refunds(organization_id,order_id);
CREATE TABLE IF NOT EXISTS refund_items (
 id TEXT PRIMARY KEY, refund_id TEXT NOT NULL REFERENCES refunds(id),
 order_item_id TEXT NOT NULL REFERENCES order_items(id),
 quantity INTEGER NOT NULL CHECK(quantity > 0), amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
 restock INTEGER NOT NULL DEFAULT 0 CHECK(restock IN (0,1))
);
CREATE TABLE IF NOT EXISTS returned_quantities (
 order_item_id TEXT PRIMARY KEY REFERENCES order_items(id), quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0)
);
CREATE TRIGGER IF NOT EXISTS refund_quantity_guard BEFORE INSERT ON refund_items
BEGIN
 SELECT RAISE(ABORT,'REFUND_QUANTITY_EXCEEDED')
 WHERE NEW.quantity + COALESCE((SELECT quantity FROM returned_quantities WHERE order_item_id=NEW.order_item_id),0)
  > (SELECT quantity FROM order_items WHERE id=NEW.order_item_id);
 SELECT RAISE(ABORT,'REFUND_ORDER_MISMATCH')
 WHERE (SELECT order_id FROM order_items WHERE id=NEW.order_item_id)
  != (SELECT order_id FROM refunds WHERE id=NEW.refund_id);
END;
CREATE TRIGGER IF NOT EXISTS refund_quantity_apply AFTER INSERT ON refund_items
BEGIN
 INSERT INTO returned_quantities(order_item_id,quantity) VALUES(NEW.order_item_id,NEW.quantity)
 ON CONFLICT(order_item_id) DO UPDATE SET quantity=quantity+excluded.quantity;
END;
CREATE TRIGGER IF NOT EXISTS stock_tenant_guard BEFORE INSERT ON stock_movements
BEGIN
 SELECT RAISE(ABORT,'INVALID_STOCK_TENANT')
 WHERE NOT EXISTS(SELECT 1 FROM variants WHERE id=NEW.variant_id AND organization_id=NEW.organization_id)
 OR NOT EXISTS(SELECT 1 FROM stores WHERE id=NEW.store_id AND organization_id=NEW.organization_id);
 SELECT RAISE(ABORT,'INSUFFICIENT_STOCK')
 WHERE NEW.delta < 0 AND COALESCE((
 SELECT quantity FROM stock_balances WHERE organization_id=NEW.organization_id
 AND store_id=NEW.store_id AND variant_id=NEW.variant_id
 ),0)+NEW.delta < 0;
END;
CREATE TRIGGER IF NOT EXISTS stock_movement_apply AFTER INSERT ON stock_movements
BEGIN
 INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version)
 VALUES(NEW.organization_id,NEW.store_id,NEW.variant_id,NEW.delta,1)
 ON CONFLICT(organization_id,store_id,variant_id)
 DO UPDATE SET quantity=quantity+excluded.quantity, version=version+1;
END;
CREATE TABLE IF NOT EXISTS sync_inbox(
 id TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 event_type TEXT NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL,
 processed_at INTEGER, failure TEXT
);
CREATE INDEX IF NOT EXISTS sync_inbox_connection_idx ON sync_inbox(connection_id,created_at);
CREATE TABLE IF NOT EXISTS external_mappings(
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 external_type TEXT NOT NULL, external_id TEXT NOT NULL,
 local_id TEXT NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,external_type,external_id)
);
CREATE INDEX IF NOT EXISTS external_mappings_local_idx ON external_mappings(organization_id,local_id);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_session_per_register ON register_sessions(register_id) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS variants_org_barcode_idx ON variants(organization_id,barcode);

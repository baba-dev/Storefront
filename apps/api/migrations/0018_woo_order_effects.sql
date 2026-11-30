-- Cumulative desired stock effects; every movement is keyed to a single remote order line.
CREATE TABLE IF NOT EXISTS woo_order_lines (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 remote_order_id TEXT NOT NULL, remote_line_id TEXT NOT NULL,
 remote_product_id INTEGER NOT NULL,remote_variation_id INTEGER NOT NULL DEFAULT 0,
 mapping_id TEXT REFERENCES woo_mappings(id),
 variant_id TEXT REFERENCES variants(id), store_id TEXT REFERENCES stores(id),
 ordered_quantity INTEGER NOT NULL CHECK(ordered_quantity>=0),
 refunded_quantity INTEGER NOT NULL DEFAULT 0 CHECK(refunded_quantity>=0),
 applied_quantity INTEGER NOT NULL DEFAULT 0 CHECK(applied_quantity>=0),
 last_fingerprint TEXT NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,remote_order_id,remote_line_id)
);
CREATE INDEX IF NOT EXISTS woo_order_lines_lookup ON woo_order_lines(organization_id,connection_id,remote_order_id);
CREATE TABLE IF NOT EXISTS woo_stock_effects (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 remote_order_id TEXT NOT NULL, remote_line_id TEXT NOT NULL,
 movement_id TEXT NOT NULL UNIQUE REFERENCES stock_movements(id),
 delta INTEGER NOT NULL, resulting_applied_quantity INTEGER NOT NULL,
 snapshot_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(connection_id,remote_order_id,remote_line_id,snapshot_hash)
);
CREATE INDEX IF NOT EXISTS woo_stock_effects_order ON woo_stock_effects(connection_id,remote_order_id,remote_line_id);

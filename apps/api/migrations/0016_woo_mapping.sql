-- WooCommerce 2.0 mapping/fulfillment and explicit operator approval.
CREATE TABLE IF NOT EXISTS woo_settings (
 connection_id TEXT PRIMARY KEY REFERENCES integration_connections(id),
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 state TEXT NOT NULL DEFAULT 'paused' CHECK(state IN ('paused','active','degraded','quarantined')),
 fulfillment_store_id TEXT REFERENCES stores(id),
 last_reconcile_at INTEGER, last_error_code TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
-- Existing Woo 1.x connections are migrated PAUSED; never auto-enable two-way stock.
INSERT OR IGNORE INTO woo_settings(connection_id,organization_id,state,fulfillment_store_id,created_at,updated_at)
 SELECT id,organization_id,'paused',
  json_extract(config_json,'$.fulfillmentStoreId'),created_at,created_at
 FROM integration_connections WHERE provider='woocommerce';
CREATE INDEX IF NOT EXISTS woo_settings_tenant ON woo_settings(organization_id,state);
CREATE TABLE IF NOT EXISTS woo_mappings (
 id TEXT PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 remote_product_id INTEGER NOT NULL CHECK(remote_product_id>0),
 remote_variation_id INTEGER NOT NULL DEFAULT 0 CHECK(remote_variation_id>=0),
 local_product_id TEXT REFERENCES products(id),
 local_variant_id TEXT REFERENCES variants(id),
 sku TEXT, attributes_json TEXT NOT NULL DEFAULT '{}',
 remote_name TEXT NOT NULL, remote_price_minor INTEGER,
 remote_fingerprint TEXT NOT NULL,
 remote_stock_mode TEXT NOT NULL DEFAULT 'variation' CHECK(remote_stock_mode IN ('parent','variation','unmanaged')),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','conflict','archived')),
 fulfillment_store_id TEXT REFERENCES stores(id),
 last_seen_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,remote_product_id,remote_variation_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS woo_mapping_local_approved
 ON woo_mappings(connection_id,local_variant_id) WHERE state='approved' AND local_variant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS woo_mapping_review ON woo_mappings(organization_id,connection_id,state);
CREATE TABLE IF NOT EXISTS woo_conflicts (
 id TEXT PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 mapping_id TEXT REFERENCES woo_mappings(id),
 remote_order_id TEXT, code TEXT NOT NULL,
 detail_json TEXT NOT NULL DEFAULT '{}',
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved','dismissed')),
 resolution TEXT, actor_id TEXT REFERENCES users(id),
 created_at INTEGER NOT NULL, resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS woo_conflicts_review ON woo_conflicts(organization_id,connection_id,state,created_at);

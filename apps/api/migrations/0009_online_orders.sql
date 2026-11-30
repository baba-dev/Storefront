CREATE TABLE IF NOT EXISTS online_orders(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 external_order_id TEXT NOT NULL,
 fulfillment_store_id TEXT REFERENCES stores(id),
 status TEXT NOT NULL,currency TEXT NOT NULL,total_minor INTEGER NOT NULL DEFAULT 0,
 stock_state TEXT NOT NULL CHECK(stock_state IN ('not_paid','not_mapped','applied','stock_conflict','missing_product')),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,external_order_id)
);
CREATE INDEX IF NOT EXISTS online_orders_conn_idx ON online_orders(connection_id,created_at);
CREATE UNIQUE INDEX IF NOT EXISTS woo_order_stock_once
ON stock_movements(reason,reference_id,variant_id) WHERE reason='woocommerce_order';

-- Split-tender change tracking, fiscal-year sequential receipt numbers, cash rounding, and COGS snapshots.
CREATE TABLE IF NOT EXISTS store_counters (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  fiscal_year_code TEXT NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 0 CHECK(next_seq >= 0),
  PRIMARY KEY (organization_id, store_id, fiscal_year_code)
);

ALTER TABLE orders ADD COLUMN order_number TEXT;
ALTER TABLE orders ADD COLUMN fiscal_year_code TEXT;
ALTER TABLE orders ADD COLUMN rounding_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN cost_total_minor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN override_actor_id TEXT REFERENCES users(id);
CREATE UNIQUE INDEX IF NOT EXISTS orders_store_order_number_unique
  ON orders(organization_id, store_id, order_number) WHERE order_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_store_created_idx
  ON orders(organization_id, store_id, created_at DESC, id DESC);

ALTER TABLE order_items ADD COLUMN cost_minor_snapshot INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_payments ADD COLUMN change_minor INTEGER NOT NULL DEFAULT 0;

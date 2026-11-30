ALTER TABLE variants ADD COLUMN tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000);
CREATE TRIGGER IF NOT EXISTS order_register_guard BEFORE INSERT ON orders WHEN NEW.register_session_id IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'SESSION_CLOSED')
 WHERE NOT EXISTS (
  SELECT 1 FROM register_sessions rs JOIN registers r ON r.id=rs.register_id
  WHERE rs.id=NEW.register_session_id AND rs.closed_at IS NULL
  AND rs.organization_id=NEW.organization_id AND r.organization_id=NEW.organization_id
  AND r.store_id=NEW.store_id
 );
END;
CREATE TABLE IF NOT EXISTS transfers(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 from_store_id TEXT NOT NULL REFERENCES stores(id),
 to_store_id TEXT NOT NULL REFERENCES stores(id),
 variant_id TEXT NOT NULL REFERENCES variants(id),
 quantity INTEGER NOT NULL CHECK(quantity>0),
 status TEXT NOT NULL CHECK(status IN('sent','received')),
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL,received_at INTEGER
);
CREATE INDEX IF NOT EXISTS transfers_org_idx ON transfers(organization_id,created_at);
CREATE TABLE IF NOT EXISTS plan_entitlements (
 organization_id TEXT PRIMARY KEY REFERENCES organizations(id),
 plan TEXT NOT NULL DEFAULT 'free' CHECK(plan IN ('free','pro','business')),
 max_stores INTEGER NOT NULL DEFAULT 1,max_registers INTEGER NOT NULL DEFAULT 1,
 max_products INTEGER NOT NULL DEFAULT 500,
 created_at INTEGER NOT NULL
);

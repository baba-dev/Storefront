-- Phase N3: optimistic, idempotent bulk catalog edits.
ALTER TABLE variants ADD COLUMN catalog_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE catalog_bulk_operations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  actor_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  UNIQUE(organization_id,idempotency_key)
);
CREATE TABLE catalog_bulk_operation_lines (
  operation_id TEXT NOT NULL REFERENCES catalog_bulk_operations(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  expected_version INTEGER NOT NULL,
  old_price_minor INTEGER NOT NULL,
  new_price_minor INTEGER NOT NULL,
  old_cost_minor INTEGER NOT NULL,
  new_cost_minor INTEGER NOT NULL,
  PRIMARY KEY(operation_id,variant_id)
);

CREATE TRIGGER catalog_bulk_line_version_guard
BEFORE INSERT ON catalog_bulk_operation_lines
BEGIN
  SELECT RAISE(ABORT,'CATALOG_BULK_STALE') WHERE NOT EXISTS (
    SELECT 1 FROM variants v WHERE v.id=NEW.variant_id
      AND v.organization_id=NEW.organization_id AND v.catalog_version=NEW.expected_version
      AND v.price_minor=NEW.old_price_minor AND v.cost_minor=NEW.old_cost_minor
  );
END;

-- Ordinary catalog writes must invalidate a previously reviewed bulk operation.
CREATE TRIGGER catalog_variant_version_update AFTER UPDATE OF price_minor,cost_minor,name,sku,currency,tax_rate_bps,tax_mode,track_stock ON variants
WHEN NEW.catalog_version=OLD.catalog_version AND (
 NEW.price_minor IS NOT OLD.price_minor OR NEW.cost_minor IS NOT OLD.cost_minor OR NEW.name IS NOT OLD.name OR NEW.sku IS NOT OLD.sku OR NEW.currency IS NOT OLD.currency OR NEW.tax_rate_bps IS NOT OLD.tax_rate_bps OR NEW.tax_mode IS NOT OLD.tax_mode OR NEW.track_stock IS NOT OLD.track_stock)
BEGIN UPDATE variants SET catalog_version=catalog_version+1 WHERE id=NEW.id AND organization_id=NEW.organization_id; END;
CREATE TRIGGER catalog_product_version_update AFTER UPDATE OF category_id,status,name ON products
WHEN NEW.category_id IS NOT OLD.category_id OR NEW.status IS NOT OLD.status OR NEW.name IS NOT OLD.name
BEGIN UPDATE variants SET catalog_version=catalog_version+1 WHERE product_id=NEW.id AND organization_id=NEW.organization_id; END;

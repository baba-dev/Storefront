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

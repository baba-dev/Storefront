-- Multi-line store-to-store inventory transfers while preserving idempotency per (reason, transfer_id, variant_id).
CREATE TABLE IF NOT EXISTS transfer_lines (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES transfers(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  UNIQUE(transfer_id, variant_id)
);
CREATE INDEX IF NOT EXISTS transfer_lines_transfer_idx ON transfer_lines(organization_id, transfer_id);

INSERT OR IGNORE INTO transfer_lines (id, transfer_id, organization_id, variant_id, quantity)
  SELECT id, id, organization_id, variant_id, quantity FROM transfers;

DROP INDEX IF EXISTS transfer_movement_once;
CREATE UNIQUE INDEX IF NOT EXISTS transfer_movement_once
  ON stock_movements(reason, reference_id, variant_id)
  WHERE reason IN ('transfer_sent', 'transfer_received');

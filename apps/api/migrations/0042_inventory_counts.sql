-- Phase N1: durable cycle/full counts with explicit review and atomic approval.
CREATE TABLE inventory_counts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  kind TEXT NOT NULL CHECK(kind IN ('cycle','full')),
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft','submitted','approved','rejected')),
  note TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  submitted_by TEXT REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  rejected_by TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  submitted_at INTEGER,
  approved_at INTEGER,
  rejected_at INTEGER
);
CREATE INDEX inventory_counts_org_store_created_idx
  ON inventory_counts(organization_id,store_id,created_at DESC);

CREATE TABLE inventory_count_lines (
  count_id TEXT NOT NULL REFERENCES inventory_counts(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  expected_quantity INTEGER NOT NULL,
  expected_version INTEGER NOT NULL,
  counted_quantity INTEGER CHECK(counted_quantity IS NULL OR counted_quantity >= 0),
  discrepancy_quantity INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(count_id,variant_id)
);
CREATE INDEX inventory_count_lines_org_variant_idx
  ON inventory_count_lines(organization_id,variant_id);

-- Approval writes a movement whose delta is based on the live balance, not the
-- stale count-opening snapshot. Refuse any raced or fabricated adjustment.
CREATE TRIGGER inventory_count_movement_guard
BEFORE INSERT ON stock_movements
WHEN NEW.reason='inventory_count'
BEGIN
  SELECT RAISE(ABORT,'COUNT_APPROVAL_STALE')
  WHERE NEW.reference_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM inventory_counts c
    JOIN inventory_count_lines l
      ON l.count_id=c.id AND l.organization_id=c.organization_id
    WHERE c.id=NEW.reference_id
      AND c.organization_id=NEW.organization_id
      AND c.store_id=NEW.store_id
      AND c.status='submitted'
      AND l.variant_id=NEW.variant_id
      AND l.counted_quantity IS NOT NULL
      AND NEW.delta=l.counted_quantity-COALESCE((
        SELECT sb.quantity FROM stock_balances sb
        WHERE sb.organization_id=NEW.organization_id
          AND sb.store_id=NEW.store_id AND sb.variant_id=NEW.variant_id
      ),0)
  );
END;

CREATE TRIGGER inventory_count_submit_complete_guard
BEFORE UPDATE OF status ON inventory_counts
WHEN NEW.status='submitted' AND OLD.status='draft'
BEGIN
  SELECT RAISE(ABORT,'COUNT_INCOMPLETE') WHERE EXISTS (
    SELECT 1 FROM inventory_count_lines l
    WHERE l.count_id=OLD.id AND l.counted_quantity IS NULL
  );
END;

-- An approval is allowed only for an unchanged physical/valuation snapshot.
-- The first statement in the atomic approval batch touches the submitted
-- header, including when all counted discrepancies are zero.
CREATE TRIGGER inventory_count_snapshot_guard BEFORE UPDATE OF updated_at ON inventory_counts
WHEN OLD.status='submitted' AND NEW.status='submitted'
BEGIN
 SELECT RAISE(ABORT,'COUNT_APPROVAL_STALE') WHERE EXISTS(
  SELECT 1 FROM inventory_count_lines l
  LEFT JOIN stock_balances sb ON sb.organization_id=l.organization_id AND sb.store_id=OLD.store_id AND sb.variant_id=l.variant_id
  JOIN variants v ON v.id=l.variant_id AND v.organization_id=l.organization_id
  JOIN products p ON p.id=v.product_id AND p.organization_id=v.organization_id
  WHERE l.count_id=OLD.id AND (COALESCE(sb.version,0)<>l.expected_version OR COALESCE(sb.quantity,0)<>l.expected_quantity OR v.track_stock<>1 OR p.status<>'active')
 );
END;
CREATE TRIGGER inventory_count_approved_guard BEFORE UPDATE OF status ON inventory_counts
WHEN NEW.status='approved'
BEGIN
 SELECT RAISE(ABORT,'COUNT_APPROVAL_STALE') WHERE OLD.status<>'submitted' OR EXISTS(
 SELECT 1 FROM inventory_count_lines l LEFT JOIN stock_balances sb ON sb.organization_id=l.organization_id AND sb.store_id=OLD.store_id AND sb.variant_id=l.variant_id
 WHERE l.count_id=OLD.id AND (l.counted_quantity IS NULL OR COALESCE(sb.quantity,0)<>l.counted_quantity)
 );
END;

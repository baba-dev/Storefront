-- Accounting-grade Moving Weighted Average Cost (WAC), COGS snapshots, PO landed costs, and valuation indexes.

ALTER TABLE stock_balances ADD COLUMN total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_cost_minor >= 0);
ALTER TABLE stock_balances ADD COLUMN avg_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(avg_cost_minor >= 0);

UPDATE stock_balances
SET avg_cost_minor = COALESCE((SELECT v.cost_minor FROM variants v WHERE v.id = stock_balances.variant_id), 0),
    total_cost_minor = CASE
      WHEN quantity > 0 THEN quantity * COALESCE((SELECT v.cost_minor FROM variants v WHERE v.id = stock_balances.variant_id), 0)
      ELSE 0
    END;

ALTER TABLE stock_movements ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_minor >= 0);
ALTER TABLE stock_movements ADD COLUMN cost_delta_minor INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS stock_movements_org_reason_created_idx
  ON stock_movements(organization_id, reason, created_at);

DROP TRIGGER IF EXISTS stock_movement_apply;
CREATE TRIGGER stock_movement_apply AFTER INSERT ON stock_movements
BEGIN
  INSERT INTO stock_balances(organization_id, store_id, variant_id, quantity, version, total_cost_minor, avg_cost_minor)
  VALUES(
    NEW.organization_id,
    NEW.store_id,
    NEW.variant_id,
    NEW.delta,
    1,
    CASE WHEN NEW.delta > 0 THEN MAX(0, NEW.cost_delta_minor) ELSE 0 END,
    CASE
      WHEN NEW.delta > 0 AND NEW.cost_delta_minor > 0 THEN ((NEW.cost_delta_minor * 2 + NEW.delta) / (2 * NEW.delta))
      WHEN NEW.unit_cost_minor > 0 THEN NEW.unit_cost_minor
      ELSE 0
    END
  )
  ON CONFLICT(organization_id, store_id, variant_id)
  DO UPDATE SET
    quantity = stock_balances.quantity + excluded.quantity,
    version = stock_balances.version + 1,
    total_cost_minor = CASE
      WHEN stock_balances.quantity + excluded.quantity <= 0 THEN 0
      ELSE MAX(0, stock_balances.total_cost_minor + NEW.cost_delta_minor)
    END,
    avg_cost_minor = CASE
      WHEN stock_balances.quantity + excluded.quantity > 0 THEN
        ((CASE
            WHEN stock_balances.quantity + excluded.quantity <= 0 THEN 0
            ELSE MAX(0, stock_balances.total_cost_minor + NEW.cost_delta_minor)
          END) * 2 + (stock_balances.quantity + excluded.quantity))
        / (2 * (stock_balances.quantity + excluded.quantity))
      WHEN NEW.reason = 'revaluation' THEN NEW.unit_cost_minor
      WHEN NEW.unit_cost_minor > 0 THEN NEW.unit_cost_minor
      ELSE stock_balances.avg_cost_minor
    END;
END;

ALTER TABLE purchase_orders ADD COLUMN shipping_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(shipping_cost_minor >= 0);
ALTER TABLE purchase_orders ADD COLUMN other_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(other_cost_minor >= 0);
ALTER TABLE purchase_orders ADD COLUMN landed_allocation TEXT NOT NULL DEFAULT 'by_value' CHECK(landed_allocation IN ('by_value', 'by_quantity'));

ALTER TABLE purchase_receipt_items ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_minor >= 0);
ALTER TABLE purchase_receipt_items ADD COLUMN total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_cost_minor >= 0);

ALTER TABLE transfer_lines ADD COLUMN unit_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_minor >= 0);
ALTER TABLE transfer_lines ADD COLUMN total_cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_cost_minor >= 0);

ALTER TABLE order_items ADD COLUMN cogs_total_minor INTEGER NOT NULL DEFAULT 0 CHECK(cogs_total_minor >= 0);

ALTER TABLE refunds ADD COLUMN cogs_reversed_minor INTEGER NOT NULL DEFAULT 0 CHECK(cogs_reversed_minor >= 0);
ALTER TABLE refund_items ADD COLUMN cogs_minor INTEGER NOT NULL DEFAULT 0 CHECK(cogs_minor >= 0);

-- The application calculates moving-WAC outflow before opening the atomic
-- D1 batch. A competing sale, return or receipt can alter the authoritative
-- pool before the batch runs. Refuse a stale cost snapshot rather than record
-- phantom COGS or silently clamp the remaining pool to zero.
-- The SQLite writer evaluates this immediately before the movement INSERT.
-- Do NOT silently retry by generating a new idempotency reference.
CREATE TRIGGER IF NOT EXISTS stock_outflow_wac_guard
BEFORE INSERT ON stock_movements
WHEN NEW.delta < 0
BEGIN
  SELECT RAISE(ABORT, 'WAC_COST_STALE')
  WHERE EXISTS (
    SELECT 1
    FROM stock_balances sb
    WHERE sb.organization_id=NEW.organization_id
      AND sb.store_id=NEW.store_id
      AND sb.variant_id=NEW.variant_id
      AND sb.quantity > 0
      AND sb.total_cost_minor > 0
      AND NEW.cost_delta_minor != -(
        CASE WHEN -NEW.delta >= sb.quantity THEN sb.total_cost_minor
        ELSE
          -- Integer-only half-up prorating; avoid floating-point money math.
          (sb.total_cost_minor / sb.quantity) * (-NEW.delta)
          + ((sb.total_cost_minor % sb.quantity) * (-NEW.delta) * 2 + sb.quantity)
              / (2 * sb.quantity)
        END
      )
  );
END;

-- Revaluation uses a pre-read stock count and existing cost pool. Concurrent
-- receipts/sales must not silently turn that stale snapshot into an arbitrary
-- stock asset write-off. Refuse the stale request atomically and let the
-- operator retry after reviewing the current pool.
CREATE TRIGGER IF NOT EXISTS stock_revaluation_wac_guard
BEFORE INSERT ON stock_movements
WHEN NEW.reason='revaluation' AND NEW.delta=0
BEGIN
  SELECT RAISE(ABORT, 'WAC_COST_STALE')
  WHERE NEW.cost_delta_minor != COALESCE((
    SELECT sb.quantity * NEW.unit_cost_minor - sb.total_cost_minor
    FROM stock_balances sb
    WHERE sb.organization_id=NEW.organization_id
      AND sb.store_id=NEW.store_id
      AND sb.variant_id=NEW.variant_id
  ),0);
END;

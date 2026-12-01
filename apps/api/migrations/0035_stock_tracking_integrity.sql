-- PR-K2: keep variant tracking status and inventory balances consistent at the D1 writer.
-- This is append-only; never modify committed migrations 0001-0034.
--
-- Do not silently normalize legacy quantities or destroy existing merchant inventory.
-- If a legacy untracked variant has nonzero on-hand units, fail this migration
-- and resolve it with the merchant under the protected PR-I change procedure.
CREATE TABLE _migration_0035_tracking_preflight (
  violation INTEGER NOT NULL CHECK (violation=0)
);
INSERT INTO _migration_0035_tracking_preflight(violation)
 SELECT 1 FROM variants v
 JOIN stock_balances sb ON sb.variant_id=v.id AND sb.organization_id=v.organization_id
 WHERE v.track_stock=0 AND sb.quantity<>0 LIMIT 1;
DROP TABLE _migration_0035_tracking_preflight;

-- This guard executes inside the same SQLite transaction as the toggle.
-- It covers every store in the tenant, not just the store selected in UI.
CREATE TRIGGER IF NOT EXISTS variant_tracking_disable_guard
BEFORE UPDATE OF track_stock ON variants
WHEN NEW.track_stock=0 AND OLD.track_stock<>0
BEGIN
 SELECT RAISE(ABORT,'STOCK_TRACKING_IN_USE')
 WHERE EXISTS (
  SELECT 1 FROM stock_balances sb
  WHERE sb.organization_id=OLD.organization_id
    AND sb.variant_id=OLD.id AND sb.quantity<>0
 );
END;

-- Otherwise a movement already in flight could replenish an untracked
-- variant after tracking was disabled. Abort before writing a ledger entry.
CREATE TRIGGER IF NOT EXISTS untracked_stock_movement_guard
BEFORE INSERT ON stock_movements
WHEN NEW.delta<>0
BEGIN
 SELECT RAISE(ABORT,'UNTRACKED_STOCK_MOVEMENT')
 WHERE EXISTS (
  SELECT 1 FROM variants v
  WHERE v.id=NEW.variant_id
    AND v.organization_id=NEW.organization_id AND v.track_stock=0
 );
END;

-- Defense in depth: no direct balance write may bypass the ledger guard.
-- Zero-quantity rows for low-stock thresholds remain valid.
CREATE TRIGGER IF NOT EXISTS untracked_stock_balance_insert_guard
BEFORE INSERT ON stock_balances
WHEN NEW.quantity<>0
BEGIN
 SELECT RAISE(ABORT,'UNTRACKED_STOCK_MOVEMENT')
 WHERE EXISTS (
  SELECT 1 FROM variants v
  WHERE v.id=NEW.variant_id
    AND v.organization_id=NEW.organization_id AND v.track_stock=0
 );
END;

CREATE TRIGGER IF NOT EXISTS untracked_stock_balance_update_guard
BEFORE UPDATE OF quantity ON stock_balances
WHEN NEW.quantity<>0
BEGIN
 SELECT RAISE(ABORT,'UNTRACKED_STOCK_MOVEMENT')
 WHERE EXISTS (
  SELECT 1 FROM variants v
  WHERE v.id=NEW.variant_id
    AND v.organization_id=NEW.organization_id AND v.track_stock=0
 );
END;

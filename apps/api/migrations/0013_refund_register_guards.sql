-- PR-E: additive controls for historical cash reconciliation and exactly-once refunds.
ALTER TABLE register_sessions ADD COLUMN expected_cash_at_close_minor INTEGER;
ALTER TABLE register_sessions ADD COLUMN cash_variance_at_close_minor INTEGER;
ALTER TABLE refunds ADD COLUMN cash_session_id TEXT REFERENCES register_sessions(id);
ALTER TABLE refund_items ADD COLUMN returned_before INTEGER NOT NULL DEFAULT 0 CHECK(returned_before>=0);
ALTER TABLE refund_items ADD COLUMN tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor>=0);
ALTER TABLE order_payments ADD COLUMN verification TEXT NOT NULL DEFAULT 'cashier_attested'
  CHECK(verification IN ('cashier_attested','provider_verified'));
ALTER TABLE order_payments ADD COLUMN attested_by_user_id TEXT REFERENCES users(id);

CREATE TABLE IF NOT EXISTS refund_request_keys(
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 key TEXT NOT NULL,
 order_id TEXT NOT NULL REFERENCES orders(id),
 request_hash TEXT NOT NULL,
 refund_id TEXT NOT NULL REFERENCES refunds(id),
 response_json TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(organization_id,key)
);
CREATE INDEX IF NOT EXISTS refund_request_order_idx ON refund_request_keys(organization_id,order_id);

-- A read-time open-session check is insufficient if a concurrent request closes the shift.
CREATE TRIGGER IF NOT EXISTS cash_movement_open_guard
BEFORE INSERT ON cash_movements
BEGIN
 SELECT RAISE(ABORT,'SESSION_CLOSED')
 WHERE NOT EXISTS (
  SELECT 1 FROM register_sessions rs
  WHERE rs.id=NEW.register_session_id
    AND rs.organization_id=NEW.organization_id AND rs.closed_at IS NULL
 );
END;

-- The refund must be booked into an OPEN register in the same store as the order.
-- This keeps the original closed shift immutable when a customer returns later.
CREATE TRIGGER IF NOT EXISTS cash_refund_register_guard
BEFORE INSERT ON refunds WHEN NEW.method='cash'
BEGIN
 SELECT RAISE(ABORT,'REFUND_REGISTER_REQUIRED')
 WHERE NEW.cash_session_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM register_sessions s
  JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
  JOIN orders o ON o.id=NEW.order_id AND o.organization_id=s.organization_id
  WHERE s.id=NEW.cash_session_id AND s.organization_id=NEW.organization_id
    AND s.closed_at IS NULL AND r.store_id=o.store_id
 );
END;

-- Prevent stale read-before-write calculations when two refunds race for one line.
-- The existing refund_quantity_guard still prevents over-return.
CREATE TRIGGER IF NOT EXISTS refund_returned_snapshot_guard
BEFORE INSERT ON refund_items
BEGIN
 SELECT RAISE(ABORT,'REFUND_STALE')
 WHERE NEW.returned_before != COALESCE((
  SELECT quantity FROM returned_quantities WHERE order_item_id=NEW.order_item_id
 ),0);
END;

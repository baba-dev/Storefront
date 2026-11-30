-- PR-H: idempotent drawer mutations and immutable, exactly-once shift-close audit.
-- Forward-only and safe to apply to already populated Storefront D1 databases.
CREATE TABLE IF NOT EXISTS cash_movement_request_keys (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  request_key TEXT NOT NULL,
  register_session_id TEXT NOT NULL REFERENCES register_sessions(id),
  request_hash TEXT NOT NULL,
  movement_id TEXT NOT NULL REFERENCES cash_movements(id),
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (organization_id,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS cash_movement_request_movement_unique
  ON cash_movement_request_keys(movement_id);
CREATE INDEX IF NOT EXISTS cash_movement_requests_session_idx
  ON cash_movement_request_keys(organization_id,register_session_id,created_at);

ALTER TABLE register_sessions ADD COLUMN closed_by TEXT REFERENCES users(id);
ALTER TABLE register_sessions ADD COLUMN close_request_key TEXT;
ALTER TABLE register_sessions ADD COLUMN close_request_hash TEXT;
ALTER TABLE register_sessions ADD COLUMN close_notes TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS register_close_request_unique
  ON register_sessions(organization_id,close_request_key) WHERE close_request_key IS NOT NULL;

-- Auditing belongs to the same atomic UPDATE as the immutable cash snapshot.
-- A losing concurrent close makes no state transition and therefore no audit.
CREATE TRIGGER IF NOT EXISTS register_closed_once_audit
AFTER UPDATE OF closed_at ON register_sessions
WHEN OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL
BEGIN
  INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
  VALUES(
    lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-8' || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))),
    NEW.organization_id,NEW.closed_by,'register.closed',NEW.id,
    json_object('closingCashMinor',NEW.closing_cash_minor,
      'expectedCashMinor',NEW.expected_cash_at_close_minor,
      'varianceMinor',NEW.cash_variance_at_close_minor,
      'notes',NEW.close_notes),NEW.closed_at
  );
END;

-- Prevent drawer withdrawals from exceeding the cash currently recorded.
-- This statement is evaluated inside INSERT, not via a stale browser total.
CREATE TRIGGER IF NOT EXISTS cash_movement_drawer_guard
BEFORE INSERT ON cash_movements WHEN NEW.amount_minor < 0
BEGIN
  SELECT RAISE(ABORT,'INSUFFICIENT_DRAWER_CASH')
  WHERE NEW.amount_minor + COALESCE((
    SELECT rs.opening_cash_minor
      + COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay
        JOIN orders o ON o.id=pay.order_id
        WHERE o.organization_id=rs.organization_id
          AND o.register_session_id=rs.id
          AND o.status IN ('completed','partially_returned','returned')
          AND pay.method='cash'),0)
      + COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm
        WHERE cm.organization_id=rs.organization_id
          AND cm.register_session_id=rs.id),0)
      - COALESCE((SELECT SUM(rf.amount_minor) FROM refunds rf
        JOIN orders o ON o.id=rf.order_id
        WHERE rf.organization_id=rs.organization_id AND rf.method='cash'
          AND (rf.cash_session_id=rs.id
            OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0)
    FROM register_sessions rs
    WHERE rs.id=NEW.register_session_id AND rs.organization_id=NEW.organization_id
  ),0) < 0;
END;

-- Consolidated drawer liquidity: refunds are also physical cash removals.
-- Without this guard, a refund racing a bank drop can overdraw the recorded
-- drawer even though individual cash_movements have an underflow check.
-- The existing cash_refund_register_guard still rejects closed/wrong-store
-- sessions; this only checks liquidity for a valid open session.
CREATE TRIGGER IF NOT EXISTS cash_refund_drawer_guard
BEFORE INSERT ON refunds WHEN NEW.method='cash'
BEGIN
  SELECT RAISE(ABORT,'INSUFFICIENT_DRAWER_CASH')
  WHERE EXISTS(
    SELECT 1 FROM register_sessions rs
    WHERE rs.id=NEW.cash_session_id
      AND rs.organization_id=NEW.organization_id
      AND rs.closed_at IS NULL
      AND NEW.amount_minor > rs.opening_cash_minor
        + COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay
          JOIN orders o ON o.id=pay.order_id
          WHERE o.organization_id=rs.organization_id
            AND o.register_session_id=rs.id
            AND o.status IN ('completed','partially_returned','returned')
            AND pay.method='cash'),0)
        + COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm
          WHERE cm.organization_id=rs.organization_id
            AND cm.register_session_id=rs.id),0)
        - COALESCE((SELECT SUM(rf.amount_minor) FROM refunds rf
          JOIN orders o ON o.id=rf.order_id
          WHERE rf.organization_id=rs.organization_id AND rf.method='cash'
            AND (rf.cash_session_id=rs.id
              OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0)
  );
END;

-- Register-scoped read paths must not scan the full merchant's order history.
-- These indexes serve the cash-out/refund triggers and close reconciliation.
CREATE INDEX IF NOT EXISTS orders_cash_session_idx
  ON orders(organization_id,register_session_id,status,id);
CREATE INDEX IF NOT EXISTS refunds_cash_session_idx
  ON refunds(organization_id,cash_session_id,method);
CREATE INDEX IF NOT EXISTS cash_movements_org_session_idx
  ON cash_movements(organization_id,register_session_id,created_at,id);

-- Detect anomalous duplicate/missing shift close audit events with a targeted lookup.
CREATE INDEX IF NOT EXISTS audit_register_close_lookup_idx
  ON audit_log(organization_id,action,target_id,created_at);

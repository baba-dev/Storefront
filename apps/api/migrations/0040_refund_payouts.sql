-- Original tender payout ledger. Existing single-method refunds are backfilled.
ALTER TABLE refunds ADD COLUMN rounding_minor INTEGER NOT NULL DEFAULT 0;
CREATE TABLE refund_payouts (
 refund_id TEXT NOT NULL REFERENCES refunds(id),
 method TEXT NOT NULL CHECK(method IN ('cash','external_card','manual_upi')),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),
 PRIMARY KEY(refund_id,method)
);
INSERT INTO refund_payouts(refund_id,method,amount_minor) SELECT id,method,amount_minor FROM refunds;
DROP TRIGGER IF EXISTS cash_refund_register_guard;
DROP TRIGGER IF EXISTS cash_refund_drawer_guard;
DROP TRIGGER IF EXISTS cash_movement_drawer_guard;
CREATE TRIGGER refund_payment_cap BEFORE INSERT ON refunds BEGIN
 SELECT RAISE(ABORT,'REFUND_PAYMENT_CAP') WHERE NOT EXISTS(SELECT 1 FROM orders o WHERE o.id=NEW.order_id AND o.organization_id=NEW.organization_id
 AND NEW.amount_minor+COALESCE((SELECT SUM(r.amount_minor) FROM refunds r WHERE r.organization_id=NEW.organization_id AND r.order_id=NEW.order_id),0)<=o.total_minor);
END;
CREATE TRIGGER refund_payout_guard BEFORE INSERT ON refund_payouts BEGIN
 SELECT RAISE(ABORT,'REFUND_PAYOUT_MISMATCH') WHERE NOT EXISTS(SELECT 1 FROM refunds r WHERE r.id=NEW.refund_id AND NEW.amount_minor+COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp WHERE rp.refund_id=r.id),0)<=r.amount_minor AND (r.method='original' OR r.method=NEW.method));
 SELECT RAISE(ABORT,'REFUND_PAYOUT_CAP') WHERE EXISTS(SELECT 1 FROM refunds r WHERE r.id=NEW.refund_id AND r.method='original'
 AND NEW.amount_minor+COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp JOIN refunds prior ON prior.id=rp.refund_id WHERE prior.organization_id=r.organization_id AND prior.order_id=r.order_id AND rp.method=NEW.method),0)>COALESCE((SELECT SUM(p.amount_minor) FROM order_payments p WHERE p.order_id=r.order_id AND p.method=NEW.method),0));
END;
CREATE TRIGGER refund_cash_payout_guard BEFORE INSERT ON refund_payouts WHEN NEW.method='cash' BEGIN
 SELECT RAISE(ABORT,'REFUND_REGISTER_REQUIRED') WHERE NOT EXISTS(
  SELECT 1 FROM refunds rf JOIN orders o ON o.id=rf.order_id AND o.organization_id=rf.organization_id JOIN register_sessions s ON s.id=rf.cash_session_id AND s.organization_id=rf.organization_id
  JOIN registers r ON r.id=s.register_id AND r.organization_id=s.organization_id
  WHERE rf.id=NEW.refund_id AND s.closed_at IS NULL AND r.store_id=o.store_id);
 SELECT RAISE(ABORT,'INSUFFICIENT_DRAWER_CASH') WHERE EXISTS(
  SELECT 1 FROM refunds f JOIN register_sessions rs ON rs.id=f.cash_session_id AND rs.organization_id=f.organization_id WHERE f.id=NEW.refund_id AND
  NEW.amount_minor>rs.opening_cash_minor
  +COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay JOIN orders o ON o.id=pay.order_id WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id AND o.status IN ('completed','partially_returned','returned') AND pay.method='cash'),0)
  +COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm WHERE cm.organization_id=rs.organization_id AND cm.register_session_id=rs.id),0)
  -COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp JOIN refunds rf ON rf.id=rp.refund_id JOIN orders o ON o.id=rf.order_id WHERE rf.organization_id=rs.organization_id AND rp.method='cash' AND (rf.cash_session_id=rs.id OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0));
END;
CREATE TRIGGER refund_legacy_payout AFTER INSERT ON refunds WHEN NEW.method<>'original' BEGIN
 INSERT INTO refund_payouts(refund_id,method,amount_minor) VALUES(NEW.id,NEW.method,NEW.amount_minor);
END;
CREATE TRIGGER refund_payout_completion BEFORE INSERT ON refund_request_keys BEGIN
 SELECT RAISE(ABORT,'REFUND_PAYOUT_MISMATCH') WHERE NOT EXISTS(
  SELECT 1 FROM refunds r WHERE r.id=NEW.refund_id AND r.organization_id=NEW.organization_id AND r.order_id=NEW.order_id
  AND COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp WHERE rp.refund_id=r.id),0)=r.amount_minor
  AND COALESCE((SELECT SUM(ri.amount_minor) FROM refund_items ri WHERE ri.refund_id=r.id),0)+r.rounding_minor=r.amount_minor);
END;
CREATE TRIGGER refund_payout_no_update BEFORE UPDATE ON refund_payouts BEGIN SELECT RAISE(ABORT,'REFUND_PAYOUT_IMMUTABLE'); END;
CREATE TRIGGER refund_payout_no_delete BEFORE DELETE ON refund_payouts BEGIN SELECT RAISE(ABORT,'REFUND_PAYOUT_IMMUTABLE'); END;
CREATE TRIGGER cash_movement_drawer_guard BEFORE INSERT ON cash_movements WHEN NEW.amount_minor<0 BEGIN
 SELECT RAISE(ABORT,'INSUFFICIENT_DRAWER_CASH') WHERE NEW.amount_minor+COALESCE((
  SELECT rs.opening_cash_minor
  +COALESCE((SELECT SUM(pay.amount_minor) FROM order_payments pay JOIN orders o ON o.id=pay.order_id WHERE o.organization_id=rs.organization_id AND o.register_session_id=rs.id AND o.status IN ('completed','partially_returned','returned') AND pay.method='cash'),0)
  +COALESCE((SELECT SUM(cm.amount_minor) FROM cash_movements cm WHERE cm.organization_id=rs.organization_id AND cm.register_session_id=rs.id),0)
  -COALESCE((SELECT SUM(rp.amount_minor) FROM refund_payouts rp JOIN refunds rf ON rf.id=rp.refund_id JOIN orders o ON o.id=rf.order_id WHERE rf.organization_id=rs.organization_id AND rp.method='cash' AND (rf.cash_session_id=rs.id OR (rf.cash_session_id IS NULL AND o.register_session_id=rs.id))),0)
  FROM register_sessions rs WHERE rs.id=NEW.register_session_id AND rs.organization_id=NEW.organization_id
 ),0)<0;
END;

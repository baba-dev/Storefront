-- A journal entry is both the immutable movement and the new balance at that revision.
ALTER TABLE organizations ADD COLUMN loyalty_json TEXT CHECK(loyalty_json IS NULL OR json_valid(loyalty_json));
ALTER TABLE order_items ADD COLUMN earned_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN redeemed_points INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN loyalty_discount_minor INTEGER NOT NULL DEFAULT 0;

CREATE TABLE wallet_events (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 customer_id TEXT NOT NULL REFERENCES customers(id), store_id TEXT NOT NULL REFERENCES stores(id),
 actor_id TEXT NOT NULL REFERENCES users(id), revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('adjust','sale','return')),
 order_id TEXT REFERENCES orders(id), refund_id TEXT REFERENCES refunds(id),
 credit_delta INTEGER NOT NULL, points_delta INTEGER NOT NULL,
 credit_after INTEGER NOT NULL CHECK(credit_after BETWEEN 0 AND 9007199254740991),
 points_after INTEGER NOT NULL CHECK(points_after BETWEEN 0 AND 9007199254740991),
 request_key TEXT NOT NULL, request_hash TEXT NOT NULL, reason TEXT NOT NULL,
 detail_json TEXT NOT NULL CHECK(json_valid(detail_json)), created_at INTEGER NOT NULL,
 UNIQUE(organization_id,customer_id,revision), UNIQUE(organization_id,kind,request_key),
 CHECK(typeof(credit_after)='integer' AND typeof(points_after)='integer'
  AND typeof(credit_delta)='integer' AND typeof(points_delta)='integer'),
 CHECK((kind='adjust' AND order_id IS NULL AND refund_id IS NULL)
  OR (kind='sale' AND order_id IS NOT NULL AND refund_id IS NULL AND credit_delta<=0)
  OR (kind='return' AND order_id IS NOT NULL AND refund_id IS NOT NULL AND credit_delta>=0))
);
CREATE UNIQUE INDEX wallet_order ON wallet_events(organization_id,order_id) WHERE kind='sale';
CREATE UNIQUE INDEX wallet_refund ON wallet_events(organization_id,refund_id) WHERE kind='return';
CREATE INDEX wallet_history ON wallet_events(organization_id,created_at,customer_id);
CREATE VIEW wallet_current AS SELECT e.* FROM wallet_events e
 WHERE NOT EXISTS(SELECT 1 FROM wallet_events n WHERE n.organization_id=e.organization_id
 AND n.customer_id=e.customer_id AND n.revision>e.revision);
CREATE TRIGGER wallet_guard BEFORE INSERT ON wallet_events BEGIN
 SELECT RAISE(ABORT,'WALLET_SCOPE') WHERE
 NOT EXISTS(SELECT 1 FROM customers WHERE id=NEW.customer_id AND organization_id=NEW.organization_id)
 OR NOT EXISTS(SELECT 1 FROM stores WHERE id=NEW.store_id AND organization_id=NEW.organization_id)
 OR NOT EXISTS(SELECT 1 FROM memberships WHERE user_id=NEW.actor_id AND organization_id=NEW.organization_id
  AND status='active' AND (role IN ('owner','manager') OR (NEW.kind<>'adjust' AND role='cashier')))
 OR (NEW.order_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM orders WHERE organization_id=NEW.organization_id
  AND id=NEW.order_id AND customer_id=NEW.customer_id AND store_id=NEW.store_id));
 SELECT RAISE(ABORT,'WALLET_CHANGED') WHERE NEW.revision<>1+COALESCE((SELECT MAX(revision)
  FROM wallet_events WHERE organization_id=NEW.organization_id AND customer_id=NEW.customer_id),0)
 OR NEW.credit_after<>NEW.credit_delta+COALESCE((SELECT credit_after FROM wallet_events WHERE
  organization_id=NEW.organization_id AND customer_id=NEW.customer_id AND revision=NEW.revision-1),0)
 OR NEW.points_after<>NEW.points_delta+COALESCE((SELECT points_after FROM wallet_events WHERE
  organization_id=NEW.organization_id AND customer_id=NEW.customer_id AND revision=NEW.revision-1),0);
 SELECT RAISE(ABORT,'WALLET_CHANGED') WHERE NEW.kind='sale' AND
 (json_extract(NEW.detail_json,'$.rules') IS NOT (SELECT loyalty_json FROM organizations WHERE id=NEW.organization_id)
 OR -NEW.credit_delta<>COALESCE((SELECT SUM(amount_minor) FROM order_payments
 WHERE order_id=NEW.order_id AND method='store_credit'),0));
 SELECT RAISE(ABORT,'REFUND_PAYOUT_MISMATCH') WHERE NEW.kind='return'
 AND NOT EXISTS(SELECT 1 FROM refunds r WHERE r.id=NEW.refund_id AND r.order_id=NEW.order_id AND r.organization_id=NEW.organization_id
 AND (NEW.credit_delta=0 OR (r.method='store_credit' AND NEW.credit_delta=r.amount_minor) OR
 (r.method='original' AND NEW.credit_delta+COALESCE((SELECT SUM(credit_delta) FROM wallet_events e
 WHERE e.organization_id=r.organization_id AND e.order_id=r.order_id AND kind='return'),0)
 <=COALESCE((SELECT SUM(amount_minor) FROM order_payments WHERE order_id=r.order_id AND method='store_credit'),0))));
END;
CREATE TRIGGER wallet_record AFTER INSERT ON wallet_events BEGIN
 INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at)
 VALUES(NEW.id,NEW.organization_id,NEW.actor_id,'wallet.'||NEW.kind,NEW.customer_id,
 json_object('revision',NEW.revision,'creditDelta',NEW.credit_delta,'pointsDelta',NEW.points_delta,
 'shortfallPoints',json_extract(NEW.detail_json,'$.shortfallPoints'),'orderId',NEW.order_id,'refundId',NEW.refund_id),NEW.created_at);
END;
CREATE TRIGGER wallet_no_update BEFORE UPDATE ON wallet_events BEGIN SELECT RAISE(ABORT,'WALLET_IMMUTABLE'); END;
CREATE TRIGGER wallet_no_delete BEFORE DELETE ON wallet_events BEGIN SELECT RAISE(ABORT,'WALLET_IMMUTABLE'); END;

-- Extend the completion guard without rewriting historical payouts or their cash guards.
CREATE VIEW wallet_payouts AS
 SELECT refund_id,method,amount_minor FROM refund_payouts
 UNION ALL SELECT refund_id,'store_credit',credit_delta FROM wallet_events WHERE kind='return' AND credit_delta>0;
DROP TRIGGER refund_legacy_payout;
CREATE TRIGGER refund_legacy_payout AFTER INSERT ON refunds WHEN NEW.method NOT IN ('original','store_credit') BEGIN
 INSERT INTO refund_payouts(refund_id,method,amount_minor) VALUES(NEW.id,NEW.method,NEW.amount_minor);
END;
DROP TRIGGER refund_payout_completion;
CREATE TRIGGER refund_payout_completion BEFORE INSERT ON refund_request_keys BEGIN
 SELECT RAISE(ABORT,'REFUND_PAYOUT_MISMATCH') WHERE NOT EXISTS(
  SELECT 1 FROM refunds r WHERE r.id=NEW.refund_id AND r.organization_id=NEW.organization_id AND r.order_id=NEW.order_id
  AND COALESCE((SELECT SUM(rp.amount_minor) FROM wallet_payouts rp WHERE rp.refund_id=r.id),0)=r.amount_minor
  AND COALESCE((SELECT SUM(ri.amount_minor) FROM refund_items ri WHERE ri.refund_id=r.id),0)+r.rounding_minor=r.amount_minor);
END;

-- Atomic exchange link; the existing checkout and refund fences guard both legs.
CREATE TABLE exchanges (
 id TEXT PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 original_order_id TEXT NOT NULL REFERENCES orders(id),
 replacement_order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
 refund_id TEXT NOT NULL UNIQUE REFERENCES refunds(id),
 actor_id TEXT NOT NULL REFERENCES users(id),
 request_key TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 response_json TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(organization_id,request_key),
 CHECK(original_order_id<>replacement_order_id)
);
CREATE INDEX exchanges_original_idx ON exchanges(organization_id,original_order_id);
CREATE TRIGGER exchange_link_guard BEFORE INSERT ON exchanges BEGIN
 SELECT RAISE(ABORT,'EXCHANGE_SCOPE_MISMATCH') WHERE NOT EXISTS(
 SELECT 1 FROM orders orig JOIN orders repl ON repl.id=NEW.replacement_order_id AND repl.organization_id=orig.organization_id AND repl.store_id=orig.store_id AND repl.currency=orig.currency
 JOIN refunds f ON f.id=NEW.refund_id AND f.organization_id=orig.organization_id AND f.order_id=orig.id
 JOIN idempotency_keys ck ON ck.organization_id=orig.organization_id AND ck.key=NEW.request_key AND json_extract(ck.response,'$.data.id')=repl.id
 JOIN refund_request_keys rk ON rk.organization_id=orig.organization_id AND rk.key=NEW.request_key AND rk.refund_id=f.id
 WHERE orig.id=NEW.original_order_id AND orig.organization_id=NEW.organization_id);
END;
CREATE TRIGGER exchange_no_update BEFORE UPDATE ON exchanges BEGIN SELECT RAISE(ABORT,'EXCHANGE_IMMUTABLE'); END;
CREATE TRIGGER exchange_no_delete BEFORE DELETE ON exchanges BEGIN SELECT RAISE(ABORT,'EXCHANGE_IMMUTABLE'); END;

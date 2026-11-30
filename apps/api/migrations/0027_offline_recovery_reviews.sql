-- Recovery decisions are audit events, NEVER payment or stock movements.
-- A client-side provisional payment cannot be turned into a completed sale here.
CREATE TABLE IF NOT EXISTS offline_recovery_reviews (
 id TEXT PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 store_id TEXT NOT NULL REFERENCES stores(id),
 register_session_id TEXT NOT NULL REFERENCES register_sessions(id),
 request_key TEXT NOT NULL,
 resolution TEXT NOT NULL CHECK(resolution IN ('cash_refunded','cash_not_taken','handled_in_another_order')),
 related_order_id TEXT REFERENCES orders(id),
 review_note TEXT NOT NULL,
 actor_id TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL,
 UNIQUE(organization_id,request_key)
);
CREATE INDEX IF NOT EXISTS offline_recovery_audit ON offline_recovery_reviews(organization_id,store_id,created_at);

-- A single monetary decision per request key. Both checkout and recovery
-- INSERT this fence in their respective D1.batch transactions; a concurrent
-- transaction cannot record payment after a manager has resolved the key.
CREATE TABLE IF NOT EXISTS checkout_key_fences (
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 request_key TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('checkout','review')),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(organization_id,request_key)
);
-- Existing completed orders must also fence subsequent manager reviews.
INSERT OR IGNORE INTO checkout_key_fences (organization_id,request_key,kind,created_at)
 SELECT organization_id,key,'checkout',created_at FROM idempotency_keys;

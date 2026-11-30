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

-- Phase M: public receipt capabilities. Unmerged Phase N migrations must be renumbered on integration.
CREATE TABLE receipt_shares (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), order_id TEXT NOT NULL REFERENCES orders(id),
 actor_id TEXT NOT NULL REFERENCES users(id), token_hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('standard','gift')),
 snapshot_json TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE UNIQUE INDEX receipt_shares_active_kind_idx ON receipt_shares(organization_id,order_id,actor_id,kind) WHERE revoked_at IS NULL;
CREATE INDEX receipt_shares_order_idx ON receipt_shares(organization_id,order_id,expires_at);
CREATE TABLE receipt_share_deliveries (
 id TEXT PRIMARY KEY, share_id TEXT NOT NULL REFERENCES receipt_shares(id), recipient_hash TEXT NOT NULL,
 payload_hash TEXT NOT NULL, created_at INTEGER NOT NULL, accepted_at INTEGER, provider_id TEXT,
 UNIQUE(share_id,recipient_hash)
);

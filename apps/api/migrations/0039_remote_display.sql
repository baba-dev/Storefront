CREATE TABLE display_pairs (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id), shift_id TEXT NOT NULL REFERENCES register_sessions(id),
 actor_id TEXT NOT NULL REFERENCES users(id), auth_session_id TEXT NOT NULL REFERENCES auth_sessions(id),
 token_hash TEXT NOT NULL UNIQUE, snapshot_json TEXT, updated_at INTEGER, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE INDEX display_pairs_scope_idx ON display_pairs(organization_id,shift_id,actor_id,expires_at);
CREATE INDEX display_pairs_expiry_idx ON display_pairs(expires_at);

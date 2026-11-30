-- Idempotent transfer creation: a lost HTTP response cannot send stock twice.
CREATE TABLE IF NOT EXISTS transfer_request_keys(
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 key TEXT NOT NULL, request_hash TEXT NOT NULL,
 transfer_id TEXT NOT NULL REFERENCES transfers(id),
 response_json TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(organization_id,key)
);
CREATE INDEX IF NOT EXISTS transfer_request_ref_idx
 ON transfer_request_keys(organization_id,transfer_id);

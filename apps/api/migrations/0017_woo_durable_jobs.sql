-- D1 survives Queue message loss/expiration. All processing can be replayed.
ALTER TABLE sync_inbox ADD COLUMN state TEXT NOT NULL DEFAULT 'pending'
 CHECK(state IN ('pending','processing','retry','processed','dead'));
ALTER TABLE sync_inbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_inbox ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sync_inbox ADD COLUMN lease_until INTEGER;
ALTER TABLE sync_inbox ADD COLUMN lease_token TEXT;
ALTER TABLE sync_inbox ADD COLUMN payload_hash TEXT;
CREATE INDEX IF NOT EXISTS woo_inbox_due ON sync_inbox(state,next_attempt_at,created_at);
CREATE TABLE IF NOT EXISTS woo_jobs (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 kind TEXT NOT NULL CHECK(kind IN ('product','order','discover_products','discover_orders','reconcile','push_stock')),
 target_id TEXT, dedupe_key TEXT NOT NULL,
 payload_json TEXT NOT NULL DEFAULT '{}',
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','retry','done','dead')),
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT, lease_until INTEGER, last_error TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,dedupe_key)
);
CREATE INDEX IF NOT EXISTS woo_jobs_due ON woo_jobs(state,next_attempt_at,lease_until);
CREATE TABLE IF NOT EXISTS woo_outbox (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 mapping_id TEXT NOT NULL REFERENCES woo_mappings(id),
 store_id TEXT NOT NULL REFERENCES stores(id),
 desired_quantity INTEGER NOT NULL CHECK(desired_quantity>=0),
 local_stock_version INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','retry','done','dead')),
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT, lease_until INTEGER, last_error TEXT,
 last_confirmed_quantity INTEGER,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(connection_id,mapping_id,store_id)
);
CREATE INDEX IF NOT EXISTS woo_outbox_due ON woo_outbox(state,next_attempt_at,lease_until);
CREATE TABLE IF NOT EXISTS woo_dead_letters (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 source_kind TEXT NOT NULL, source_id TEXT NOT NULL,
 error_code TEXT NOT NULL, attempts INTEGER NOT NULL,
 created_at INTEGER NOT NULL, redriven_at INTEGER, redriven_by TEXT REFERENCES users(id),
 UNIQUE(connection_id,source_kind,source_id)
);
CREATE TABLE IF NOT EXISTS woo_sync_runs (
 id TEXT PRIMARY KEY, organization_id TEXT NOT NULL REFERENCES organizations(id),
 connection_id TEXT NOT NULL REFERENCES integration_connections(id),
 kind TEXT NOT NULL, cursor TEXT,
 scanned INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0,
 conflicts INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL,
 completed_at INTEGER, error_code TEXT
);

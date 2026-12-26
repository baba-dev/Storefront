-- Reporting and management upgrade (additive only).
-- saved_views: per-user filter presets for list pages and reports.
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  scope TEXT NOT NULL CHECK(scope IN ('orders','products','inventory','customers','reports')),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
  filters_json TEXT NOT NULL CHECK(length(filters_json) <= 4000),
  created_at INTEGER NOT NULL,
  UNIQUE(organization_id, user_id, scope, name)
);
CREATE INDEX IF NOT EXISTS saved_views_user_idx ON saved_views(organization_id, user_id, scope);

-- report_schedules: emailed summaries sent by the scheduled() handler.
-- last_period_end makes a window send-once; attempts caps retries inside a window.
CREATE TABLE IF NOT EXISTS report_schedules (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT REFERENCES stores(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  recipient_email TEXT NOT NULL CHECK(length(recipient_email) BETWEEN 5 AND 254),
  frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
  weekday INTEGER CHECK(weekday IS NULL OR weekday BETWEEN 0 AND 6),
  send_hour INTEGER NOT NULL DEFAULT 7 CHECK(send_hour BETWEEN 0 AND 23),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  last_run_at INTEGER,
  last_period_end INTEGER,
  last_status TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS report_schedules_org_idx ON report_schedules(organization_id, enabled);

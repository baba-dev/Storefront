-- POS core settings, store/register metadata, staff status/PINs, store-scoped membership, low-stock thresholds, and manager override tokens.
ALTER TABLE organizations ADD COLUMN default_tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(default_tax_rate_bps BETWEEN 0 AND 10000);
ALTER TABLE organizations ADD COLUMN tax_inclusive INTEGER NOT NULL DEFAULT 0 CHECK(tax_inclusive IN (0,1));
ALTER TABLE organizations ADD COLUMN cash_rounding_minor INTEGER NOT NULL DEFAULT 0 CHECK(cash_rounding_minor >= 0);
ALTER TABLE organizations ADD COLUMN receipt_header TEXT;
ALTER TABLE organizations ADD COLUMN receipt_footer TEXT;
ALTER TABLE organizations ADD COLUMN tax_id TEXT;
ALTER TABLE organizations ADD COLUMN fiscal_year_start_month INTEGER NOT NULL DEFAULT 4 CHECK(fiscal_year_start_month BETWEEN 1 AND 12);

ALTER TABLE stores ADD COLUMN address TEXT;
ALTER TABLE stores ADD COLUMN code TEXT;
ALTER TABLE stores ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1));

ALTER TABLE registers ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1));

ALTER TABLE customers ADD COLUMN tax_id TEXT;

ALTER TABLE memberships ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled'));
ALTER TABLE memberships ADD COLUMN pin_hash TEXT;

CREATE TABLE IF NOT EXISTS membership_stores (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  PRIMARY KEY (organization_id, user_id, store_id)
);

ALTER TABLE stock_balances ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK(low_stock_threshold >= 0);

CREATE TABLE IF NOT EXISTS override_tokens (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  manager_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK(action IN ('discount','refund','drawer_open')),
  register_session_id TEXT REFERENCES register_sessions(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS override_tokens_org_idx ON override_tokens(organization_id, expires_at);

CREATE TRIGGER IF NOT EXISTS override_token_single_use
BEFORE UPDATE OF used_at ON override_tokens
WHEN OLD.used_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'OVERRIDE_ALREADY_USED');
END;

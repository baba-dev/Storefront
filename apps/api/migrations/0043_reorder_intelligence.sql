-- Phase N2: retailer-owned reorder policy and dismissible in-app low-stock alerts.
CREATE TABLE inventory_reorder_policies (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  reorder_point INTEGER NOT NULL DEFAULT 5 CHECK(reorder_point >= 0),
  target_stock INTEGER NOT NULL DEFAULT 10 CHECK(target_stock >= reorder_point),
  lead_time_days INTEGER NOT NULL DEFAULT 7 CHECK(lead_time_days BETWEEN 0 AND 365),
  safety_stock INTEGER NOT NULL DEFAULT 0 CHECK(safety_stock >= 0),
  preferred_supplier_id TEXT REFERENCES suppliers(id),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  updated_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(organization_id,store_id,variant_id)
);
CREATE INDEX inventory_reorder_policy_store_idx
  ON inventory_reorder_policies(organization_id,store_id,enabled);

CREATE TABLE inventory_alert_state (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  acknowledged_at INTEGER,
  snoozed_until INTEGER,
  acknowledged_by TEXT REFERENCES users(id),
  PRIMARY KEY(organization_id,store_id,variant_id)
);

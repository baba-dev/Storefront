-- Online shop: settings, shop orders (stock-reserving, payment confirmed by hand),
-- and per-product shop visibility. Additive only.

CREATE TABLE IF NOT EXISTS shop_settings (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  store_id TEXT NOT NULL REFERENCES stores(id),
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK(delivery_fee_minor >= 0),
  free_delivery_over_minor INTEGER CHECK(free_delivery_over_minor IS NULL OR free_delivery_over_minor >= 0),
  pickup_enabled INTEGER NOT NULL DEFAULT 1 CHECK(pickup_enabled IN (0,1)),
  cod_enabled INTEGER NOT NULL DEFAULT 1 CHECK(cod_enabled IN (0,1)),
  upi_id TEXT,
  upi_payee TEXT,
  contact_text TEXT NOT NULL DEFAULT '',
  policy_text TEXT NOT NULL DEFAULT '',
  low_stock_threshold INTEGER NOT NULL DEFAULT 3 CHECK(low_stock_threshold >= 0),
  updated_at INTEGER NOT NULL
);
-- At most one enabled shop per deployment: public endpoints resolve this row.
CREATE UNIQUE INDEX IF NOT EXISTS shop_settings_single_enabled_idx
  ON shop_settings(enabled) WHERE enabled = 1;

CREATE TABLE IF NOT EXISTS shop_orders (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','confirmed','packed','shipped','ready','completed','cancelled')),
  fulfilment TEXT NOT NULL CHECK(fulfilment IN ('delivery','pickup')),
  payment_preference TEXT NOT NULL CHECK(payment_preference IN ('upi','cod','pickup')),
  payment_state TEXT NOT NULL DEFAULT 'awaiting' CHECK(payment_state IN ('awaiting','confirmed')),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  address_json TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor >= 0),
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK(delivery_fee_minor >= 0),
  total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
  token_hash TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(organization_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS shop_orders_org_status_created_idx
  ON shop_orders(organization_id, status, created_at);

CREATE TABLE IF NOT EXISTS shop_order_items (
  id TEXT PRIMARY KEY,
  shop_order_id TEXT NOT NULL REFERENCES shop_orders(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  name_snapshot TEXT NOT NULL,
  sku_snapshot TEXT,
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0),
  line_total_minor INTEGER NOT NULL CHECK(line_total_minor >= 0)
);
CREATE INDEX IF NOT EXISTS shop_order_items_order_idx ON shop_order_items(shop_order_id);

-- Products default to visible; existing rows backfill to 1 via the DEFAULT.
ALTER TABLE products ADD COLUMN shop_visible INTEGER NOT NULL DEFAULT 1 CHECK(shop_visible IN (0,1));
ALTER TABLE products ADD COLUMN shop_description TEXT;
ALTER TABLE products ADD COLUMN shop_sort INTEGER;

-- One reserve and one release per (order, variant): replays and double clicks are no-ops.
CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_shop_once_idx
  ON stock_movements(reason, reference_id, variant_id)
  WHERE reason IN ('shop_reserve','shop_release');

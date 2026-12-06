-- Phase N4: exact-unit identity and warranty snapshots.
ALTER TABLE variants ADD COLUMN tracking_mode TEXT NOT NULL DEFAULT 'none'
  CHECK(tracking_mode IN ('none','serial'));

CREATE TABLE serial_items (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  kind TEXT NOT NULL CHECK(kind IN ('serial','imei')),
  identifier TEXT NOT NULL,
  identifier_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('in_stock','sold','returned','repair','retired')),
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK(warranty_months BETWEEN 0 AND 120),
  note TEXT,
  received_at INTEGER NOT NULL,
  sold_order_id TEXT REFERENCES orders(id),
  sold_order_item_id TEXT REFERENCES order_items(id),
  sold_at INTEGER,
  warranty_expires_at INTEGER,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  UNIQUE(organization_id,identifier_key)
);
CREATE INDEX serial_items_store_status_idx
  ON serial_items(organization_id,store_id,status,variant_id);

CREATE TABLE order_item_serials (
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  serial_item_id TEXT NOT NULL REFERENCES serial_items(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  identifier_snapshot TEXT NOT NULL,
  warranty_expires_at INTEGER,
  PRIMARY KEY(order_item_id,serial_item_id)
);

CREATE TRIGGER order_item_serial_scope_guard
BEFORE INSERT ON order_item_serials
BEGIN
  SELECT RAISE(ABORT,'SERIAL_UNAVAILABLE') WHERE NOT EXISTS (
    SELECT 1 FROM serial_items si
    JOIN order_items oi ON oi.id=NEW.order_item_id
    JOIN orders o ON o.id=oi.order_id
    WHERE si.id=NEW.serial_item_id AND si.organization_id=NEW.organization_id
      AND si.store_id=NEW.store_id AND si.status='in_stock'
      AND si.variant_id=oi.variant_id AND o.organization_id=NEW.organization_id
      AND o.store_id=NEW.store_id AND si.identifier=NEW.identifier_snapshot
  );
END;

CREATE TRIGGER order_item_serial_mark_sold
AFTER INSERT ON order_item_serials
BEGIN
  UPDATE serial_items SET status='sold',sold_order_item_id=NEW.order_item_id,
    sold_order_id=(SELECT order_id FROM order_items WHERE id=NEW.order_item_id),
    sold_at=(SELECT created_at FROM orders WHERE id=(SELECT order_id FROM order_items WHERE id=NEW.order_item_id)),
    warranty_expires_at=NEW.warranty_expires_at,
    updated_at=(SELECT created_at FROM orders WHERE id=(SELECT order_id FROM order_items WHERE id=NEW.order_item_id))
  WHERE id=NEW.serial_item_id AND status='in_stock';
END;

CREATE TABLE IF NOT EXISTS suppliers(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 name TEXT NOT NULL,email TEXT,phone TEXT,created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS suppliers_org_idx ON suppliers(organization_id,name);
CREATE TABLE IF NOT EXISTS purchase_orders(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 store_id TEXT NOT NULL REFERENCES stores(id),
 supplier_id TEXT NOT NULL REFERENCES suppliers(id),
 status TEXT NOT NULL CHECK(status IN ('ordered','partial','received','cancelled')),
 created_by TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS purchase_orders_org_idx ON purchase_orders(organization_id,created_at);
CREATE TABLE IF NOT EXISTS purchase_order_items(
 id TEXT PRIMARY KEY,purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
 variant_id TEXT NOT NULL REFERENCES variants(id),
 quantity INTEGER NOT NULL CHECK(quantity>0),
 received_quantity INTEGER NOT NULL DEFAULT 0 CHECK(received_quantity>=0 AND received_quantity<=quantity),
 unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor>=0),
 UNIQUE(purchase_order_id,variant_id)
);
CREATE INDEX IF NOT EXISTS purchase_order_items_po_idx ON purchase_order_items(purchase_order_id);
CREATE TABLE IF NOT EXISTS purchase_receipts(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id),
 purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
 actor_id TEXT NOT NULL REFERENCES users(id),
 idempotency_key TEXT NOT NULL,request_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL,UNIQUE(organization_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS purchase_receipts_order_idx ON purchase_receipts(purchase_order_id);
CREATE TABLE IF NOT EXISTS purchase_receipt_items(
 id TEXT PRIMARY KEY,receipt_id TEXT NOT NULL REFERENCES purchase_receipts(id),
 purchase_order_item_id TEXT NOT NULL REFERENCES purchase_order_items(id),
 quantity INTEGER NOT NULL CHECK(quantity>0)
);
CREATE TRIGGER IF NOT EXISTS purchase_receipt_quantity_guard BEFORE INSERT ON purchase_receipt_items
BEGIN
 SELECT RAISE(ABORT,'PURCHASE_OVER_RECEIPT')
 WHERE (SELECT received_quantity+NEW.quantity FROM purchase_order_items WHERE id=NEW.purchase_order_item_id)
  > (SELECT quantity FROM purchase_order_items WHERE id=NEW.purchase_order_item_id);
 SELECT RAISE(ABORT,'PURCHASE_RECEIPT_MISMATCH')
 WHERE (SELECT purchase_order_id FROM purchase_order_items WHERE id=NEW.purchase_order_item_id)
  != (SELECT purchase_order_id FROM purchase_receipts WHERE id=NEW.receipt_id);
END;
CREATE TRIGGER IF NOT EXISTS purchase_receipt_quantity_apply AFTER INSERT ON purchase_receipt_items
BEGIN
 UPDATE purchase_order_items SET received_quantity=received_quantity+NEW.quantity WHERE id=NEW.purchase_order_item_id;
END;
CREATE UNIQUE INDEX IF NOT EXISTS purchase_movement_once
ON stock_movements(reason,reference_id) WHERE reason='purchase_receipt';

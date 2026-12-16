-- Phase N5: batch identity, expiry and first-expiry-first-out allocation.
ALTER TABLE variants ADD COLUMN batch_tracking INTEGER NOT NULL DEFAULT 0 CHECK(batch_tracking IN (0,1));

CREATE TABLE inventory_batches (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  variant_id TEXT NOT NULL REFERENCES variants(id),
  batch_number TEXT NOT NULL,
  batch_key TEXT NOT NULL,
  expiry_at INTEGER,
  quantity INTEGER NOT NULL CHECK(quantity>=0),
  status TEXT NOT NULL CHECK(status IN ('active','quarantined','exhausted')),
  note TEXT,
  received_at INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  UNIQUE(organization_id,store_id,variant_id,batch_key)
);
CREATE INDEX inventory_batches_fefo_idx ON inventory_batches(organization_id,store_id,variant_id,status,expiry_at,received_at);

CREATE TABLE order_item_batches (
  order_item_id TEXT NOT NULL REFERENCES order_items(id),
  batch_id TEXT NOT NULL REFERENCES inventory_batches(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),
  batch_number_snapshot TEXT NOT NULL,
  expiry_at_snapshot INTEGER,
  PRIMARY KEY(order_item_id,batch_id)
);

CREATE TRIGGER order_item_batch_scope_guard BEFORE INSERT ON order_item_batches BEGIN
  SELECT RAISE(ABORT,'BATCH_UNAVAILABLE') WHERE NOT EXISTS (
    SELECT 1 FROM inventory_batches b JOIN order_items oi ON oi.id=NEW.order_item_id JOIN orders o ON o.id=oi.order_id
    WHERE b.id=NEW.batch_id AND b.organization_id=NEW.organization_id AND b.store_id=NEW.store_id
      AND b.variant_id=oi.variant_id AND b.status='active' AND b.quantity>=NEW.quantity
      AND o.organization_id=NEW.organization_id AND o.store_id=NEW.store_id
      AND b.batch_number=NEW.batch_number_snapshot AND b.expiry_at IS NEW.expiry_at_snapshot AND (b.expiry_at IS NULL OR b.expiry_at>unixepoch())
  );
END;
CREATE TRIGGER order_item_batch_consume AFTER INSERT ON order_item_batches BEGIN
  UPDATE inventory_batches SET quantity=quantity-NEW.quantity,
    status=CASE WHEN quantity-NEW.quantity=0 THEN 'exhausted' ELSE status END,
    updated_at=(SELECT created_at FROM orders WHERE id=(SELECT order_id FROM order_items WHERE id=NEW.order_item_id))
  WHERE id=NEW.batch_id AND quantity>=NEW.quantity;
END;

CREATE TABLE refund_item_batches (
  refund_item_id TEXT NOT NULL REFERENCES refund_items(id),
  batch_id TEXT NOT NULL REFERENCES inventory_batches(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  quantity INTEGER NOT NULL CHECK(quantity>0),
  PRIMARY KEY(refund_item_id,batch_id)
);
CREATE TRIGGER refund_item_batch_guard BEFORE INSERT ON refund_item_batches BEGIN
  SELECT RAISE(ABORT,'BATCH_RETURN_EXCEEDED') WHERE (
    SELECT COALESCE(SUM(rib.quantity),0)+NEW.quantity FROM refund_item_batches rib
    JOIN refund_items ri ON ri.id=rib.refund_item_id
    WHERE ri.order_item_id=(SELECT order_item_id FROM refund_items WHERE id=NEW.refund_item_id)
      AND rib.batch_id=NEW.batch_id
  ) > COALESCE((
    SELECT oib.quantity FROM order_item_batches oib
    WHERE oib.order_item_id=(SELECT order_item_id FROM refund_items WHERE id=NEW.refund_item_id)
      AND oib.batch_id=NEW.batch_id
  ),0);
END;
CREATE TRIGGER refund_item_batch_restock AFTER INSERT ON refund_item_batches
WHEN (SELECT restock FROM refund_items WHERE id=NEW.refund_item_id)=1 BEGIN
  UPDATE inventory_batches SET quantity=quantity+NEW.quantity,status=CASE WHEN status='quarantined' OR (expiry_at IS NOT NULL AND expiry_at<=unixepoch()) THEN 'quarantined' ELSE 'active' END,
    updated_at=(SELECT created_at FROM refunds WHERE id=(SELECT refund_id FROM refund_items WHERE id=NEW.refund_item_id))
  WHERE id=NEW.batch_id AND organization_id=NEW.organization_id;
END;

CREATE TRIGGER batch_registry_stock_guard BEFORE INSERT ON inventory_batches BEGIN
 SELECT RAISE(ABORT,'BATCH_STOCK_MISMATCH') WHERE NOT EXISTS(SELECT 1 FROM stock_balances sb WHERE sb.organization_id=NEW.organization_id AND sb.store_id=NEW.store_id AND sb.variant_id=NEW.variant_id AND sb.quantity>=NEW.quantity+COALESCE((SELECT SUM(b.quantity) FROM inventory_batches b WHERE b.organization_id=NEW.organization_id AND b.store_id=NEW.store_id AND b.variant_id=NEW.variant_id),0));
END;
CREATE TRIGGER batch_stock_outflow_guard BEFORE INSERT ON stock_movements WHEN NEW.delta<0 BEGIN
 SELECT RAISE(ABORT,'BATCH_STOCK_MISMATCH') WHERE COALESCE((SELECT sb.quantity FROM stock_balances sb WHERE sb.organization_id=NEW.organization_id AND sb.store_id=NEW.store_id AND sb.variant_id=NEW.variant_id),0)+NEW.delta < COALESCE((SELECT SUM(b.quantity) FROM inventory_batches b WHERE b.organization_id=NEW.organization_id AND b.store_id=NEW.store_id AND b.variant_id=NEW.variant_id),0);
END;
CREATE TRIGGER batch_mode_mutual_exclusion BEFORE UPDATE OF batch_tracking,tracking_mode,track_stock ON variants
WHEN (NEW.batch_tracking=1 AND (NEW.tracking_mode='serial' OR NEW.track_stock<>1))
BEGIN SELECT RAISE(ABORT,'TRACKING_MODE_CONFLICT'); END;
CREATE TRIGGER sale_batch_completion BEFORE INSERT ON idempotency_keys BEGIN
 SELECT RAISE(ABORT,'BATCH_UNAVAILABLE') WHERE EXISTS(SELECT 1 FROM order_items oi JOIN variants v ON v.id=oi.variant_id WHERE oi.order_id=json_extract(NEW.response,'$.data.id') AND v.batch_tracking=1 AND oi.quantity<>COALESCE((SELECT SUM(ob.quantity) FROM order_item_batches ob WHERE ob.order_item_id=oi.id),0));
END;
CREATE TRIGGER refund_batch_completion BEFORE INSERT ON refund_request_keys BEGIN
 SELECT RAISE(ABORT,'BATCH_RETURN_EXCEEDED') WHERE EXISTS(SELECT 1 FROM refund_items ri WHERE ri.refund_id=NEW.refund_id AND EXISTS(SELECT 1 FROM order_item_batches ob WHERE ob.order_item_id=ri.order_item_id) AND ri.quantity<>COALESCE((SELECT SUM(rb.quantity) FROM refund_item_batches rb WHERE rb.refund_item_id=ri.id),0));
END;
CREATE TRIGGER refund_batch_tenant_guard BEFORE INSERT ON refund_item_batches BEGIN
 SELECT RAISE(ABORT,'BATCH_RETURN_EXCEEDED') WHERE NOT EXISTS(SELECT 1 FROM refund_items ri JOIN refunds f ON f.id=ri.refund_id JOIN order_item_batches ob ON ob.order_item_id=ri.order_item_id AND ob.batch_id=NEW.batch_id JOIN inventory_batches b ON b.id=ob.batch_id WHERE ri.id=NEW.refund_item_id AND f.organization_id=NEW.organization_id AND ob.organization_id=NEW.organization_id AND b.organization_id=NEW.organization_id);
END;

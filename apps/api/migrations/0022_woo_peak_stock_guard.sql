-- Gross lifetime stock committed is distinct from the net currently applied quantity.
-- Without a stable peak, repeated cancellation reconciliation can restock twice.
ALTER TABLE woo_order_lines ADD COLUMN peak_applied_quantity INTEGER NOT NULL DEFAULT 0
 CHECK(peak_applied_quantity>=0);
UPDATE woo_order_lines SET peak_applied_quantity=applied_quantity;
DROP TRIGGER IF EXISTS woo_stock_effect_apply;
CREATE TRIGGER woo_stock_effect_apply AFTER INSERT ON woo_stock_effects
BEGIN
 UPDATE woo_order_lines SET applied_quantity=NEW.resulting_applied_quantity,
  peak_applied_quantity=MAX(peak_applied_quantity,NEW.resulting_applied_quantity)
 WHERE connection_id=NEW.connection_id AND organization_id=NEW.organization_id
  AND remote_order_id=NEW.remote_order_id AND remote_line_id=NEW.remote_line_id;
END;

-- Compare-and-swap guard before any Woo order stock movement can commit.
ALTER TABLE woo_order_lines ADD COLUMN restock_approved_quantity INTEGER NOT NULL DEFAULT 0
 CHECK(restock_approved_quantity>=0);
ALTER TABLE woo_stock_effects ADD COLUMN before_applied_quantity INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER IF NOT EXISTS woo_stock_effect_cas BEFORE INSERT ON woo_stock_effects
BEGIN
 SELECT RAISE(ABORT,'WOO_EFFECT_STALE') WHERE NOT EXISTS(
  SELECT 1 FROM woo_order_lines l WHERE l.connection_id=NEW.connection_id
   AND l.organization_id=NEW.organization_id AND l.remote_order_id=NEW.remote_order_id
   AND l.remote_line_id=NEW.remote_line_id
   AND l.applied_quantity=NEW.before_applied_quantity
   AND NEW.resulting_applied_quantity=NEW.before_applied_quantity-NEW.delta
   AND NEW.resulting_applied_quantity>=0
 );
END;
CREATE TRIGGER IF NOT EXISTS woo_stock_effect_apply AFTER INSERT ON woo_stock_effects
BEGIN
 UPDATE woo_order_lines SET applied_quantity=NEW.resulting_applied_quantity
 WHERE connection_id=NEW.connection_id AND organization_id=NEW.organization_id
  AND remote_order_id=NEW.remote_order_id AND remote_line_id=NEW.remote_line_id;
END;

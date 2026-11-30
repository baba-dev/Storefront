-- Peak net allocation cannot represent "1 returned then 1 newly sold".
-- Track every physical decrement cumulatively, irrespective of prior restocks.
ALTER TABLE woo_order_lines ADD COLUMN gross_applied_quantity INTEGER NOT NULL DEFAULT 0
 CHECK(gross_applied_quantity>=0);
UPDATE woo_order_lines
 SET gross_applied_quantity=MAX(applied_quantity,COALESCE((
  SELECT SUM(CASE WHEN e.delta<0 THEN -e.delta ELSE 0 END)
  FROM woo_stock_effects e
  WHERE e.organization_id=woo_order_lines.organization_id
   AND e.connection_id=woo_order_lines.connection_id
   AND e.remote_order_id=woo_order_lines.remote_order_id
   AND e.remote_line_id=woo_order_lines.remote_line_id
 ),0));
DROP TRIGGER IF EXISTS woo_stock_effect_apply;
CREATE TRIGGER woo_stock_effect_apply AFTER INSERT ON woo_stock_effects
BEGIN
 UPDATE woo_order_lines SET applied_quantity=NEW.resulting_applied_quantity,
  peak_applied_quantity=MAX(peak_applied_quantity,NEW.resulting_applied_quantity),
  gross_applied_quantity=gross_applied_quantity+
   CASE WHEN NEW.delta<0 THEN -NEW.delta ELSE 0 END
 WHERE organization_id=NEW.organization_id AND connection_id=NEW.connection_id
  AND remote_order_id=NEW.remote_order_id AND remote_line_id=NEW.remote_line_id;
END;

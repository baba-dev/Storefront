-- Enforce plan limits at the final SQLite write boundary, including concurrent requests.
CREATE TRIGGER IF NOT EXISTS plan_store_limit BEFORE INSERT ON stores
BEGIN
 SELECT RAISE(ABORT,'PLAN_LIMIT') WHERE (
  SELECT COUNT(*) FROM stores WHERE organization_id=NEW.organization_id
 ) >= COALESCE((SELECT max_stores FROM plan_entitlements WHERE organization_id=NEW.organization_id),1);
END;
CREATE TRIGGER IF NOT EXISTS plan_register_limit BEFORE INSERT ON registers
BEGIN
 SELECT RAISE(ABORT,'PLAN_LIMIT') WHERE (
  SELECT COUNT(*) FROM registers WHERE organization_id=NEW.organization_id
 ) >= COALESCE((SELECT max_registers FROM plan_entitlements WHERE organization_id=NEW.organization_id),1);
END;
CREATE TRIGGER IF NOT EXISTS plan_product_limit BEFORE INSERT ON products
BEGIN
 SELECT RAISE(ABORT,'PLAN_LIMIT') WHERE (
  SELECT COUNT(*) FROM products WHERE organization_id=NEW.organization_id
 ) >= COALESCE((SELECT max_products FROM plan_entitlements WHERE organization_id=NEW.organization_id),500);
END;

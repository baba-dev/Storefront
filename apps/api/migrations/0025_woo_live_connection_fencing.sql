-- Fence old/paused Woo connections at the final D1 write boundary.
-- A worker might fetch data before the merchant pauses or supersedes an integration.
CREATE TRIGGER IF NOT EXISTS woo_stock_effect_active_connection
BEFORE INSERT ON woo_stock_effects
BEGIN
 SELECT RAISE(ABORT,'WOO_CONNECTION_INACTIVE') WHERE NOT EXISTS (
  SELECT 1 FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
  WHERE c.id=NEW.connection_id AND c.organization_id=NEW.organization_id
   AND c.provider='woocommerce' AND c.state='connected' AND s.state='active'
 );
END;
CREATE TRIGGER IF NOT EXISTS woo_mapping_insert_current
BEFORE INSERT ON woo_mappings
BEGIN
 SELECT RAISE(ABORT,'WOO_CONNECTION_INACTIVE') WHERE NOT EXISTS (
  SELECT 1 FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
  WHERE c.id=NEW.connection_id AND c.organization_id=NEW.organization_id
   AND c.provider='woocommerce' AND c.state='connected'
   AND s.state IN ('paused','active')
 );
END;
CREATE TRIGGER IF NOT EXISTS woo_mapping_update_current
BEFORE UPDATE ON woo_mappings
BEGIN
 SELECT RAISE(ABORT,'WOO_CONNECTION_INACTIVE') WHERE NOT EXISTS (
  SELECT 1 FROM integration_connections c JOIN woo_settings s ON s.connection_id=c.id
  WHERE c.id=NEW.connection_id AND c.organization_id=NEW.organization_id
   AND c.provider='woocommerce' AND c.state='connected'
   AND s.state IN ('paused','active')
 );
END;

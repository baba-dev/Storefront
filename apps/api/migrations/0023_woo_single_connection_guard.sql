-- Only one active Woo 2.0 connection may write a tenant's physical stock.
-- Historical Woo 1.x connections were migrated paused in 0016.
CREATE TRIGGER IF NOT EXISTS woo_single_active_connection
BEFORE UPDATE OF state ON woo_settings WHEN NEW.state='active'
BEGIN
 SELECT RAISE(ABORT,'WOO_ACTIVE_CONNECTION_CONFLICT')
 WHERE EXISTS(
  SELECT 1 FROM woo_settings other WHERE other.organization_id=NEW.organization_id
   AND other.connection_id<>NEW.connection_id AND other.state='active'
 );
END;

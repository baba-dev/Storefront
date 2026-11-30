-- Absolute stock outbox coalesces changes AFTER the stock balance is applied.
-- Parent-managed Woo variations require explicit review, and are NOT auto-pushed.
CREATE TRIGGER IF NOT EXISTS woo_outbox_balance_insert AFTER INSERT ON stock_balances
BEGIN
 INSERT INTO woo_outbox(id,organization_id,connection_id,mapping_id,store_id,desired_quantity,
  local_stock_version,state,next_attempt_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),NEW.organization_id,m.connection_id,m.id,NEW.store_id,
  NEW.quantity,NEW.version,'pending',unixepoch(),unixepoch(),unixepoch()
 FROM woo_mappings m JOIN woo_settings s ON s.connection_id=m.connection_id
 WHERE m.organization_id=NEW.organization_id AND m.local_variant_id=NEW.variant_id
  AND m.state='approved' AND m.remote_stock_mode='variation' AND s.state='active'
  AND COALESCE(m.fulfillment_store_id,s.fulfillment_store_id)=NEW.store_id
 ON CONFLICT(connection_id,mapping_id,store_id) DO UPDATE SET
  desired_quantity=excluded.desired_quantity,local_stock_version=excluded.local_stock_version,
  state='pending',attempts=0,next_attempt_at=unixepoch(),
  lease_token=NULL,lease_until=NULL,updated_at=unixepoch();
END;
CREATE TRIGGER IF NOT EXISTS woo_outbox_balance_update AFTER UPDATE ON stock_balances
BEGIN
 INSERT INTO woo_outbox(id,organization_id,connection_id,mapping_id,store_id,desired_quantity,
  local_stock_version,state,next_attempt_at,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),NEW.organization_id,m.connection_id,m.id,NEW.store_id,
  NEW.quantity,NEW.version,'pending',unixepoch(),unixepoch(),unixepoch()
 FROM woo_mappings m JOIN woo_settings s ON s.connection_id=m.connection_id
 WHERE m.organization_id=NEW.organization_id AND m.local_variant_id=NEW.variant_id
  AND m.state='approved' AND m.remote_stock_mode='variation' AND s.state='active'
  AND COALESCE(m.fulfillment_store_id,s.fulfillment_store_id)=NEW.store_id
 ON CONFLICT(connection_id,mapping_id,store_id) DO UPDATE SET
  desired_quantity=excluded.desired_quantity,local_stock_version=excluded.local_stock_version,
  state='pending',attempts=0,next_attempt_at=unixepoch(),
  lease_token=NULL,lease_until=NULL,updated_at=unixepoch();
END;

-- Convert 1.x simple product links to UNAPPROVED review candidates.
-- Prior applied orders remain protected by LEGACY_ORDER_BACKFILL_REQUIRED.
INSERT OR IGNORE INTO woo_mappings
(id,organization_id,connection_id,remote_product_id,remote_variation_id,
 local_product_id,local_variant_id,sku,remote_name,remote_price_minor,
 remote_fingerprint,remote_stock_mode,state,last_seen_at,updated_at)
SELECT lower(hex(randomblob(16))),m.organization_id,m.connection_id,
 CAST(m.external_id AS INTEGER),0,p.id,v.id,v.sku,p.name,v.price_minor,
 'legacy-unverified','variation','pending',unixepoch(),unixepoch()
FROM external_mappings m JOIN integration_connections c
 ON c.id=m.connection_id AND c.organization_id=m.organization_id AND c.provider='woocommerce'
 JOIN products p ON p.id=m.local_id AND p.organization_id=m.organization_id
 JOIN variants v ON v.product_id=p.id AND v.organization_id=m.organization_id
WHERE m.external_type='product' AND m.external_id<>''
 AND m.external_id NOT GLOB '*[^0-9]*'
 AND CAST(m.external_id AS INTEGER)>0
 AND v.id=(SELECT id FROM variants WHERE product_id=p.id AND organization_id=m.organization_id ORDER BY id LIMIT 1);

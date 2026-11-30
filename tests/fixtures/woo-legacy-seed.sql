-- Populated Woo 1.x snapshot before applying Woo 2.0 migrations.
INSERT INTO organizations(id,name,currency,created_at)
 VALUES('11111111-1111-4111-8111-111111111111','Legacy merchant','INR',1700000000);
INSERT INTO stores(id,organization_id,name,timezone,created_at)
 VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111',
 'Old fulfillment store','Asia/Kolkata',1700000000);
INSERT INTO products(id,organization_id,name,status,created_at)
 VALUES('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111',
 'Legacy Woo item','active',1700000000);
INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor,currency,track_stock)
 VALUES('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111',
 '33333333-3333-4333-8333-333333333333','LEGACY-301','Legacy Woo item',15000,10000,'INR',1);
INSERT INTO integration_connections(id,organization_id,provider,state,config_json,created_at)
 VALUES('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111',
 'woocommerce','connected','{"url":"https://shop.example.com","fulfillmentStoreId":"22222222-2222-4222-8222-222222222222"}',1700000000);
INSERT INTO external_mappings(id,organization_id,connection_id,external_type,external_id,local_id,updated_at)
 VALUES('66666666-6666-4666-8666-666666666666','11111111-1111-4111-8111-111111111111',
 '55555555-5555-4555-8555-555555555555','product','301',
 '33333333-3333-4333-8333-333333333333',1700000000);
INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at)
 VALUES('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444',
 5,'legacy_opening',NULL,1700000000);
INSERT INTO stock_movements(id,organization_id,store_id,variant_id,delta,reason,reference_id,created_at)
 VALUES('88888888-8888-4888-8888-888888888888','11111111-1111-4111-8111-111111111111',
 '22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444',
 -1,'woocommerce_order','99999999-9999-4999-8999-999999999999',1700000000);
INSERT INTO online_orders(id,organization_id,connection_id,external_order_id,fulfillment_store_id,
 status,currency,total_minor,stock_state,created_at,updated_at)
 VALUES('99999999-9999-4999-8999-999999999999','11111111-1111-4111-8111-111111111111',
 '55555555-5555-4555-8555-555555555555','501',
 '22222222-2222-4222-8222-222222222222','completed','INR',15000,'applied',1700000000,1700000000);

-- Disposable CI-only local D1 Woo provider fixture. NEVER applied to remote D1.
CREATE TABLE IF NOT EXISTS woo_fixture_variations (
 id INTEGER PRIMARY KEY,product_id INTEGER NOT NULL,
 sku TEXT NOT NULL,price TEXT NOT NULL,stock_quantity INTEGER NOT NULL,
 manage_stock INTEGER NOT NULL DEFAULT 1,
 attributes_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS woo_fixture_orders (
 id INTEGER PRIMARY KEY,json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS woo_fixture_failures (
 kind TEXT PRIMARY KEY,remaining INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS woo_fixture_calls (
 id TEXT PRIMARY KEY,method TEXT NOT NULL,route TEXT NOT NULL,created_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO woo_fixture_variations(id,product_id,sku,price,stock_quantity,attributes_json)
 VALUES(401,301,'COTTON-BLUE','118.00',5,'[{"name":"Color","option":"Blue"}]');
INSERT OR IGNORE INTO woo_fixture_variations(id,product_id,sku,price,stock_quantity,attributes_json)
 VALUES(402,301,'COTTON-RED','125.00',5,'[{"name":"Color","option":"Red"}]');
INSERT OR IGNORE INTO woo_fixture_failures(kind,remaining) VALUES('get',0),('put',0);

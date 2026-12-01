-- Normalized uniqueness, durable import receipt ledger, and stale absolute-stock guards.
-- Operators must audit legacy duplicates before applying the unique indexes:
-- SELECT organization_id,lower(trim(sku)),count(*) FROM variants
-- WHERE sku IS NOT NULL AND trim(sku)<>'' GROUP BY 1,2 HAVING count(*)>1;
-- SELECT organization_id,lower(trim(name)),count(*) FROM categories GROUP BY 1,2 HAVING count(*)>1;
CREATE UNIQUE INDEX IF NOT EXISTS variants_org_sku_normalized_unique
  ON variants(organization_id, lower(trim(sku))) WHERE sku IS NOT NULL AND trim(sku)<>'';
CREATE UNIQUE INDEX IF NOT EXISTS categories_org_name_normalized_unique
  ON categories(organization_id, lower(trim(name)));

CREATE TABLE IF NOT EXISTS catalog_import_jobs(
 id TEXT PRIMARY KEY,
 organization_id TEXT NOT NULL REFERENCES organizations(id),
 actor_id TEXT NOT NULL REFERENCES users(id),
 manifest_hash TEXT NOT NULL,
 store_id TEXT REFERENCES stores(id),
 existing_sku_mode TEXT NOT NULL CHECK(existing_sku_mode IN ('strict','ignore','update')),
 stock_mode TEXT NOT NULL CHECK(stock_mode IN ('preserve','add','set')),
 batch_hashes_json TEXT NOT NULL,
 total_batches INTEGER NOT NULL CHECK(total_batches BETWEEN 1 AND 200),
 applied_batches INTEGER NOT NULL DEFAULT 0 CHECK(applied_batches>=0),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 completed_at INTEGER,
 UNIQUE(organization_id, manifest_hash)
);
CREATE INDEX IF NOT EXISTS catalog_import_jobs_org_time_idx
 ON catalog_import_jobs(organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS catalog_import_batch_receipts(
 job_id TEXT NOT NULL REFERENCES catalog_import_jobs(id),
 batch_index INTEGER NOT NULL CHECK(batch_index>=0),
 payload_hash TEXT NOT NULL,
 response_json TEXT NOT NULL,
 applied_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,batch_index)
);

-- A set-to-absolute stock operation is based on a prior on-hand snapshot.
-- A concurrent sale/receipt must abort the whole D1 batch, not leave the
-- importer with a stale delta that accidentally increases the stock total.
ALTER TABLE stock_movements ADD COLUMN import_expected_quantity INTEGER;
CREATE TRIGGER IF NOT EXISTS catalog_import_absolute_stock_guard
 BEFORE INSERT ON stock_movements
 WHEN NEW.reason='import_set'
 BEGIN
   SELECT RAISE(ABORT,'IMPORT_STOCK_STALE')
   WHERE NEW.import_expected_quantity IS NULL
      OR COALESCE((SELECT sb.quantity FROM stock_balances sb
          WHERE sb.organization_id=NEW.organization_id
            AND sb.store_id=NEW.store_id
            AND sb.variant_id=NEW.variant_id),0) != NEW.import_expected_quantity;
 END;

-- Product plan limits must be enforced by the database writer too, or two
-- concurrent imports can each pass a stale app-level COUNT and exceed quota.
CREATE TRIGGER IF NOT EXISTS catalog_import_product_quota_guard
 BEFORE INSERT ON products
 BEGIN
  SELECT RAISE(ABORT,'PLAN_LIMIT')
  WHERE (SELECT COUNT(*) FROM products WHERE organization_id=NEW.organization_id)
   >= COALESCE((SELECT max_products FROM plan_entitlements
       WHERE organization_id=NEW.organization_id),500);
 END;

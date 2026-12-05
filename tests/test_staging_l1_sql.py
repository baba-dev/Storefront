"""Execute every L1 SQL read-only check against the real pre-0029 SQLite schema.

No Cloudflare credentials or remote access. All fixtures are disposable and
contain fictitious data only.
"""
import pathlib
import sqlite3
import subprocess
import unittest

ROOT=pathlib.Path(__file__).resolve().parents[1]
MIGRATIONS=ROOT / "apps" / "api" / "migrations"


class StagingL1SQLTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        all_ids=subprocess.run(
            ["node","tests/staging-l1.mjs","ids"],cwd=ROOT,check=True,
            capture_output=True,text=True).stdout.strip().splitlines()
        cls.sql={
            name:subprocess.run(["node","tests/staging-l1.mjs","sql",name],
                 cwd=ROOT,check=True,capture_output=True,text=True).stdout.strip()
            for name in all_ids
        }

    def setUp(self):
        self.db=sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA foreign_keys=ON")
        for path in sorted(MIGRATIONS.glob("*.sql")):
            if int(path.name[:4])>28:
                break
            self.db.executescript(path.read_text(encoding="utf8"))

    def violates(self,key):
        result=self.db.execute(self.sql[key]).fetchall()
        self.assertEqual(len(result),1)
        self.assertIn(result[0][0],(0,1))
        return result[0][0]

    def merchant(self):
        self.db.execute("INSERT INTO organizations(id,name,currency,created_at) VALUES('o1','Fixture','INR',1)")
        self.db.execute("INSERT INTO stores(id,organization_id,name,created_at) VALUES('s1','o1','Fixture Store',1)")
        self.db.execute("INSERT INTO products(id,organization_id,name,created_at) VALUES('p1','o1','Fixture Product',1)")
        self.db.execute("""INSERT INTO variants
            (id,organization_id,product_id,sku,name,price_minor,cost_minor,currency,track_stock)
            VALUES('v1','o1','p1','RACE-1','Fixture Variant',1000,300,'INR',1)""")

    def test_all_checks_compile_on_exact_0028_schema(self):
        # Catches checks which inadvertently depend on not-yet-migrated
        # 0029-0036 columns, incorrect SQLite operators or table names.
        self.assertEqual(len(self.sql),17)
        for name in self.sql:
            with self.subTest(name=name):
                self.assertEqual(self.violates(name),0)

    def test_stock_tracking_and_ledger_drift_are_independently_detected(self):
        self.merchant()
        self.db.execute("INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version) VALUES('o1','s1','v1',2,1)")
        self.assertEqual(self.violates("stock_ledger_mismatch"),1)
        self.assertEqual(self.violates("untracked_on_hand"),0)
        self.db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        self.assertEqual(self.violates("untracked_on_hand"),1)

    def test_0034_normalized_sku_and_category_collisions(self):
        self.merchant()
        self.db.execute("INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor) VALUES('v2','o1','p1',' race-1 ','Other',100,1)")
        self.db.execute("INSERT INTO categories(id,organization_id,name) VALUES('c1','o1','Bakery'),('c2','o1',' bakery ')")
        self.assertEqual(self.violates("duplicate_skus"),1)
        self.assertEqual(self.violates("duplicate_categories"),1)

    def test_scan_key_preflight_rejects_cross_variant_upc_ean_collision(self):
        self.merchant()
        self.db.execute("UPDATE variants SET barcode='036000291452' WHERE id='v1'")
        self.db.execute("INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor,barcode) VALUES('v2','o1','p1','V2','Other',100,1,'0036000291452')")
        self.assertEqual(self.violates("scan_code_conflicts"),1)
        self.db.commit()
        migration=(MIGRATIONS/"0037_variant_scan_codes.sql").read_text()
        with self.assertRaisesRegex(sqlite3.IntegrityError,"SCAN_CODE_CONFLICT"):
            self.db.executescript("BEGIN;"+migration+"COMMIT;")
        self.db.rollback()
        self.assertEqual(self.db.execute("SELECT barcode FROM variants ORDER BY id").fetchall(),[('036000291452',),('0036000291452',)])
        self.assertEqual(self.db.execute("SELECT count(*) FROM sqlite_master WHERE name='variant_scan_codes'").fetchone()[0],0)

    def test_scan_registry_upgrade_scope_and_atomic_updates(self):
        self.merchant()
        self.db.execute("UPDATE variants SET barcode='036000291452' WHERE id='v1'")
        self.db.execute("INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor) VALUES('v2','o1','p1','V2','Other',100,1)")
        self.db.execute("INSERT INTO organizations(id,name,currency,created_at) VALUES('o2','Other','INR',1)")
        self.db.execute("INSERT INTO products(id,organization_id,name,created_at) VALUES('p2','o2','Other Product',1)")
        self.db.execute("INSERT INTO variants(id,organization_id,product_id,sku,name,price_minor,cost_minor,barcode) VALUES('v3','o2','p2','V2','Other',100,1,'0036000291452')")
        self.assertEqual(self.violates("scan_code_conflicts"),0)
        self.db.executescript((MIGRATIONS/"0037_variant_scan_codes.sql").read_text())
        self.assertEqual(self.db.execute("SELECT variant_id FROM variant_scan_codes WHERE organization_id='o1' AND scan_key='036000291452'").fetchall(),[('v1',)])
        with self.assertRaisesRegex(sqlite3.IntegrityError,"SCAN_CODE_CONFLICT"):
            self.db.execute("UPDATE variants SET barcode='0036000291452',price_minor=1 WHERE id='v2'")
        self.assertEqual(self.db.execute("SELECT barcode,price_minor FROM variants WHERE id='v2'").fetchone(),(None,100))
        self.db.execute("INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) VALUES('o1','v1','alias','Alternate-1')")
        with self.assertRaisesRegex(sqlite3.IntegrityError,"SCAN_CODE_CONFLICT"):
            self.db.execute("UPDATE variants SET sku='alternate-1' WHERE id='v2'")
        with self.assertRaisesRegex(sqlite3.IntegrityError,"SCAN_CODE_SCOPE"):
            self.db.execute("INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) VALUES('o2','v1','alias','Foreign')")
        for i in range(19):
            self.db.execute("INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) VALUES('o1','v1','alias',?)",(f'Alias-{i}',))
        with self.assertRaisesRegex(sqlite3.IntegrityError,"SCAN_ALIAS_LIMIT"):
            self.db.execute("INSERT INTO variant_scan_codes(organization_id,variant_id,kind,code) VALUES('o1','v1','alias','Excess')")
        self.db.execute("UPDATE variants SET sku='NEW-SKU' WHERE id='v1'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM variant_scan_codes WHERE variant_id='v1' AND kind='alias'").fetchone()[0],20)
        self.assertEqual(self.db.execute("SELECT count(*) FROM variant_scan_codes WHERE variant_id='v1' AND scan_key='race-1'").fetchone()[0],0)

    def test_overflow_preflight_detects_out_of_safe_integer_product(self):
        self.merchant()
        self.db.execute("UPDATE variants SET cost_minor=9007199254740991 WHERE id='v1'")
        self.db.execute("INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version) VALUES('o1','s1','v1',2,1)")
        self.assertEqual(self.violates("valuation_seed_overflow"),1)

    def test_invalid_balance_scope_cannot_hide_in_another_tenant(self):
        self.merchant()
        self.db.execute("INSERT INTO organizations(id,name,currency,created_at) VALUES('o2','Other','INR',1)")
        self.db.execute("INSERT INTO stock_balances(organization_id,store_id,variant_id,quantity,version) VALUES('o2','s1','v1',0,0)")
        self.assertEqual(self.violates("inventory_scope"),1)


if __name__=="__main__":
    unittest.main()

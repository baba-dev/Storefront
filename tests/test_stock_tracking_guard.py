"""SQL-level regression for D1 stock-tracking guards (the same 0035 file Wrangler applies)."""
import sqlite3
import unittest
from pathlib import Path

MIGRATION = (Path(__file__).resolve().parents[1] /
             "apps/api/migrations/0035_stock_tracking_integrity.sql").read_text()


def fixture():
    db = sqlite3.connect(":memory:")
    db.executescript("""
        CREATE TABLE variants (
          id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, track_stock INTEGER NOT NULL
        );
        CREATE TABLE stock_balances (
          organization_id TEXT NOT NULL, store_id TEXT NOT NULL,
          variant_id TEXT NOT NULL, quantity INTEGER NOT NULL,
          PRIMARY KEY(organization_id,store_id,variant_id)
        );
        CREATE TABLE stock_movements (
          id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, store_id TEXT NOT NULL,
          variant_id TEXT NOT NULL, delta INTEGER NOT NULL
        );
        INSERT INTO variants VALUES('v1','tenant-a',1);
        INSERT INTO variants VALUES('v2','tenant-b',1);
        INSERT INTO stock_balances VALUES('tenant-a','store-a','v1',0);
        INSERT INTO stock_balances VALUES('tenant-a','store-b','v1',0);
        INSERT INTO stock_balances VALUES('tenant-b','store-c','v2',0);
    """)
    return db


class TrackingIntegrityTests(unittest.TestCase):
    def test_migration_rejects_legacy_untracked_nonzero_stock(self):
        db = fixture()
        db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        db.execute("UPDATE stock_balances SET quantity=2 WHERE variant_id='v1' AND store_id='store-b'")
        with self.assertRaises(sqlite3.IntegrityError):
            db.executescript(MIGRATION)
        self.assertEqual(db.execute(
            "SELECT quantity FROM stock_balances WHERE variant_id='v1' AND store_id='store-b'"
        ).fetchone()[0], 2)
        db.close()

    def test_disabling_tracking_checks_every_store_and_does_not_mutate_rows(self):
        db = fixture()
        db.executescript(MIGRATION)
        db.execute("UPDATE stock_balances SET quantity=3 WHERE variant_id='v1' AND store_id='store-b'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "STOCK_TRACKING_IN_USE"):
            db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        self.assertEqual(db.execute("SELECT track_stock FROM variants WHERE id='v1'").fetchone()[0], 1)
        self.assertEqual(db.execute(
            "SELECT quantity FROM stock_balances WHERE variant_id='v1' AND store_id='store-b'"
        ).fetchone()[0], 3)
        db.execute("UPDATE stock_balances SET quantity=0 WHERE variant_id='v1' AND store_id='store-b'")
        db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        self.assertEqual(db.execute("SELECT track_stock FROM variants WHERE id='v1'").fetchone()[0], 0)
        db.close()

    def test_untracked_ledger_and_balance_writes_fail_closed(self):
        db = fixture()
        db.executescript(MIGRATION)
        db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "UNTRACKED_STOCK_MOVEMENT"):
            db.execute("INSERT INTO stock_movements VALUES('m1','tenant-a','store-a','v1',1)")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "UNTRACKED_STOCK_MOVEMENT"):
            db.execute("INSERT INTO stock_balances VALUES('tenant-a','store-d','v1',2)")
        with self.assertRaisesRegex(sqlite3.IntegrityError, "UNTRACKED_STOCK_MOVEMENT"):
            db.execute("UPDATE stock_balances SET quantity=1 WHERE variant_id='v1'")
        self.assertEqual(db.execute("SELECT count(*) FROM stock_movements WHERE id='m1'").fetchone()[0], 0)
        self.assertEqual(db.execute("SELECT sum(quantity) FROM stock_balances WHERE variant_id='v1'").fetchone()[0], 0)
        # Zero-valued threshold rows remain permitted, and re-enabling tracked stock allows receipts.
        db.execute("INSERT INTO stock_balances VALUES('tenant-a','store-d','v1',0)")
        db.execute("UPDATE variants SET track_stock=1 WHERE id='v1'")
        db.execute("INSERT INTO stock_movements VALUES('m2','tenant-a','store-a','v1',1)")
        db.close()

    def test_tenant_scoped_guards_do_not_confuse_other_variant_ids(self):
        db = fixture()
        db.executescript(MIGRATION)
        db.execute("UPDATE stock_balances SET quantity=8 WHERE variant_id='v2'")
        db.execute("UPDATE variants SET track_stock=0 WHERE id='v1'")
        self.assertEqual(db.execute("SELECT track_stock FROM variants WHERE id='v1'").fetchone()[0], 0)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "STOCK_TRACKING_IN_USE"):
            db.execute("UPDATE variants SET track_stock=0 WHERE id='v2'")
        db.close()


if __name__ == "__main__":
    unittest.main()

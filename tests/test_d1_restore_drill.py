"""Fault-injection tests for staging D1 backup restore.
All data and database files are created locally and disposed of.
"""
import importlib.util
import pathlib
import re
import sqlite3
import tempfile
import unittest
from hashlib import sha256

path = pathlib.Path("tests/d1-restore-drill.py")
spec = importlib.util.spec_from_file_location("d1restore", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class RestoreDrillTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.sql = pathlib.Path(self.temp.name) / "fixture.sql"
        source = sqlite3.connect(":memory:")
        for table in module.CORE:
            source.execute('CREATE TABLE "'+table+'" (id TEXT PRIMARY KEY, n INTEGER NOT NULL)')
        for i in range(40):
            source.execute("INSERT INTO orders(id,n) VALUES(?,?)",
                           ("fixture-order-" + str(i), i))
        source.commit()
        self.sql.write_text("\n".join(source.iterdump())+"\n",encoding="utf-8")
        source.close()
        self.assertGreater(self.sql.stat().st_size,1024)

    def test_restored_rows_and_schema_match_export(self):
        result = module.run(self.sql)
        self.assertTrue(result["core_rows_unchanged"])
        self.assertEqual(result["rehearsed_migrations"],[])
        self.assertTrue(result["restored"])
        self.assertEqual(result["export_sha256"],sha256(self.sql.read_bytes()).hexdigest())
        self.assertNotIn("core_counts",result)

    def test_missing_tables_fail_closed(self):
        original=self.sql.read_text()
        damaged=re.sub(r'CREATE TABLE "?audit_log"?', 'CREATE TABLE missing_audit_log', original)
        self.assertNotEqual(original,damaged)
        self.sql.write_text(damaged)
        with self.assertRaisesRegex(ValueError, "Missing core tables"):
            module.run(self.sql)

    def test_oversize_dump_rejected_before_loading(self):
        with self.sql.open("ab") as out:
            out.truncate(256 * 1024 * 1024 + 1)
        with self.assertRaisesRegex(ValueError, "safe CI restore limit"):
            module.run(self.sql)

    def test_additive_column_migration_preserves_baseline_rows(self):
        import json
        import os
        cwd=os.getcwd()
        root=pathlib.Path(self.temp.name)
        migration_dir=root / "apps" / "api" / "migrations"
        migration_dir.mkdir(parents=True,exist_ok=True)
        migration=migration_dir / "0099_additive.sql"
        migration.write_text("ALTER TABLE orders ADD COLUMN notes TEXT;\n",encoding="utf-8")
        manifest=root / "plan.json"
        manifest.write_text(json.dumps({"pending":[{
            "name":migration.name,"sha256":sha256(migration.read_bytes()).hexdigest()
        }]}),encoding="utf-8")
        try:
            os.chdir(root)
            result=module.run(self.sql,manifest)
            self.assertTrue(result["core_rows_unchanged"])
            self.assertEqual(result["rehearsed_migrations"],["0099_additive.sql"])
        finally:
            os.chdir(cwd)

    def test_equal_count_sql_mutation_fails(self):
        import json
        import os
        cwd=os.getcwd()
        root=pathlib.Path(self.temp.name)
        migration_dir=root / "apps" / "api" / "migrations"
        migration_dir.mkdir(parents=True)
        sql="UPDATE orders SET n=987654 WHERE id='fixture-order-0';\n"
        migration=migration_dir / "0099_test.sql"
        migration.write_text(sql,encoding="utf-8")
        manifest=root / "plan.json"
        manifest.write_text(json.dumps({"pending":[{
            "name":migration.name,"sha256":sha256(migration.read_bytes()).hexdigest()
        }]}),encoding="utf-8")
        try:
            os.chdir(root)
            with self.assertRaisesRegex(ValueError, "core financial rows"):
                module.run(self.sql,manifest)
        finally:
            os.chdir(cwd)

    def test_missing_dump_fails(self):
        self.sql.write_text("SELECT 1;")
        with self.assertRaisesRegex(ValueError, "implausibly short"):
            module.run(self.sql)

    def test_corrupt_sql_fails(self):
        self.sql.write_text(self.sql.read_text()+"\nCREATE TABLE broken(;\n")
        with self.assertRaises(sqlite3.DatabaseError):
            module.run(self.sql)

if __name__=="__main__":
    unittest.main()

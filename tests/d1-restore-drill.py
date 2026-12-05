#!/usr/bin/env python3
"""Restore a Cloudflare D1 SQL export into a DISPOSABLE SQLite database.
No network calls or remote restore. Fail closed on missing data, integrity
errors, incompatible migrations, or changed core financial row counts.
Never print SQL or customer information in logs.
"""
import argparse
import hashlib
import json
import pathlib
import sqlite3
import tempfile
import time

CORE = ("organizations", "users", "register_sessions", "orders",
        "order_payments", "refunds", "cash_movements", "audit_log")
COMMERCE = ('stores', 'registers', 'products', 'variants', 'stock_balances', 'stock_movements',
            'order_items', 'refund_items', 'transfers', 'purchase_orders', 'purchase_receipt_items')

def run(dump_path, plan_path=None, evidence_path=None, require_commerce=False):
    started = time.monotonic()
    protected = CORE + COMMERCE if require_commerce else CORE
    dump = pathlib.Path(dump_path)
    if not dump.is_file() or dump.stat().st_size < 1024:
        raise ValueError("Export is absent or implausibly short")
    # Prevent an oversized SQL export exhausting the hosted runner. Larger
    # databases require an isolated streaming restore instead of skipping it.
    if dump.stat().st_size > 256 * 1024 * 1024:
        raise ValueError("Export exceeds safe CI restore limit; use isolated restore infrastructure")
    hasher = hashlib.sha256()
    with dump.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(chunk)
    digest = hasher.hexdigest()
    with tempfile.TemporaryDirectory(prefix="staging-d1-drill-") as temporary:
        db = sqlite3.connect(str(pathlib.Path(temporary) / "restored.db"))
        try:
            db.executescript(dump.read_text(encoding="utf-8"))
            def inspect(compare_columns=None):
                tables = {row[0] for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'")}
                missing = set(protected) - tables
                if missing:
                    raise ValueError("Missing core tables: " + ", ".join(sorted(missing)))
                result = db.execute("PRAGMA integrity_check").fetchone()
                if not result or result[0] != "ok":
                    raise ValueError("Restored SQLite database failed integrity_check")
                fks = db.execute("PRAGMA foreign_key_check").fetchall()
                if fks:
                    raise ValueError("Restored SQLite database has foreign-key errors")
                counts, digests, columns = {}, {}, {}
                for name in protected:
                    table = '"' + name + '"'
                    counts[name] = db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
                    all_columns = [row[1] for row in db.execute("PRAGMA table_info(" + table + ")")]
                    cols = (compare_columns or {}).get(name, all_columns)
                    if not cols or any(col not in all_columns for col in cols):
                        raise ValueError("Core financial identifier or original column disappeared")
                    columns[name] = cols
                    # Compare only ORIGINAL columns; additive migrations may
                    # introduce new columns without changing historical rows.
                    quoted = ','.join('"' + col.replace('"', '""') + '"' for col in cols)
                    h = hashlib.sha256()
                    pk = sorted((row[5], row[1]) for row in db.execute('PRAGMA table_info(' + table + ')') if row[5])
                    order = ','.join('"' + col.replace('"', '""') + '"' for _, col in pk) or quoted
                    for row in db.execute("SELECT " + quoted + " FROM " + table + ' ORDER BY ' + order):
                        h.update(repr(tuple(row)).encode("utf-8"))
                        h.update(bytes([10]))
                    digests[name] = h.digest()
                return counts, digests, columns, len(tables)
            original, original_digests, original_columns, table_count = inspect()
            applied = []
            if plan_path:
                plan = json.loads(pathlib.Path(plan_path).read_text(encoding="utf-8"))
                for entry in plan.get("pending", []):
                    name = entry["name"]
                    if not name.endswith(".sql") or "/" in name or "\\" in name:
                        raise ValueError("Invalid pending migration filename")
                    sql_path = pathlib.Path("apps/api/migrations") / name
                    data = sql_path.read_bytes()
                    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
                        raise ValueError("Migration hash mismatch: " + name)
                    db.executescript(data.decode("utf-8"))
                    applied.append(name)
            final, final_digests, _, final_tables = inspect(original_columns)
            if require_commerce and '0032_cogs_valuation.sql' in applied:
                if db.execute("""SELECT 1 FROM stock_balances b JOIN variants v ON v.id=b.variant_id
                    WHERE b.total_cost_minor<>CASE WHEN b.quantity>0 THEN b.quantity*v.cost_minor ELSE 0 END
                    OR b.avg_cost_minor<>v.cost_minor LIMIT 1""").fetchone():
                    raise ValueError('WAC migration seed mismatch')
            if require_commerce and '0037_variant_scan_codes.sql' in applied:
                sql = pathlib.Path('tests/staging-post-migration.sql').read_text(encoding='utf-8')
                if db.execute(sql).fetchall() != [(0,)]:
                    raise ValueError('Post-migration commerce invariants failed')
            if original != final or original_digests != final_digests:
                raise ValueError("Migration changed core financial rows or contents; requires separate review")
            # Never upload merchant row counts or row digests in public Actions
            # artifacts, even when the source database is staging.
            result = {"restored": True, "export_sha256": digest, "tables": table_count,
                      "tables_after": final_tables, "core_rows_unchanged": True,
                      "rehearsed_migrations": applied, "commerce_rows_verified": require_commerce,
                      "local_restore_elapsed_ms": round((time.monotonic()-started)*1000)}
            if evidence_path:
                pathlib.Path(evidence_path).write_text(
                    json.dumps(result, sort_keys=True, indent=2) + "\n", encoding="utf-8")
            print("D1 restore and integrity drill PASSED; core tables:",
                  len(original), "pending rehearsed:", len(applied))
            return result
        finally:
            db.close()
if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--sql", required=True)
    parser.add_argument("--plan")
    parser.add_argument("--evidence")
    parser.add_argument('--require-commerce', action='store_true')
    args = parser.parse_args()
    run(args.sql, args.plan, args.evidence, args.require_commerce)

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

CORE = ("organizations", "users", "register_sessions", "orders",
        "order_payments", "refunds", "cash_movements", "audit_log")
def run(dump_path, plan_path=None, evidence_path=None):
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
                missing = set(CORE) - tables
                if missing:
                    raise ValueError("Missing core tables: " + ", ".join(sorted(missing)))
                result = db.execute("PRAGMA integrity_check").fetchone()
                if not result or result[0] != "ok":
                    raise ValueError("Restored SQLite database failed integrity_check")
                fks = db.execute("PRAGMA foreign_key_check").fetchall()
                if fks:
                    raise ValueError("Restored SQLite database has foreign-key errors")
                counts, digests, columns = {}, {}, {}
                for name in CORE:
                    table = '"' + name + '"'
                    counts[name] = db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
                    all_columns = [row[1] for row in db.execute("PRAGMA table_info(" + table + ")")]
                    cols = (compare_columns or {}).get(name, all_columns)
                    if not cols or any(col not in all_columns for col in cols) or "id" not in cols:
                        raise ValueError("Core financial identifier or original column disappeared")
                    columns[name] = cols
                    # Compare only ORIGINAL columns; additive migrations may
                    # introduce new columns without changing historical rows.
                    quoted = ','.join('"' + col.replace('"', '""') + '"' for col in cols)
                    h = hashlib.sha256()
                    for row in db.execute("SELECT " + quoted + " FROM " + table + ' ORDER BY id'):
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
            if original != final or original_digests != final_digests:
                raise ValueError("Migration changed core financial rows or contents; requires separate review")
            # Never upload merchant row counts or row digests in public Actions
            # artifacts, even when the source database is staging.
            result = {"restored": True, "export_sha256": digest, "tables": table_count,
                      "tables_after": final_tables, "core_rows_unchanged": True,
                      "rehearsed_migrations": applied}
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
    args = parser.parse_args()
    run(args.sql, args.plan, args.evidence)

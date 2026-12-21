#!/usr/bin/env python3
"""Local rehearsal: apply all migrations to an in-memory SQLite DB, run the generator output, report errors and rows."""
import sqlite3, subprocess, sys, json, glob, os, time
root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
keys = sys.argv[1:] or ['toys', 'grocery', 'mall', 'pharmacy', 'electronics']
now = int(time.time())
db_path = os.environ.get('SEED_DB', ':memory:')
c = sqlite3.connect(db_path); c.isolation_level = None
for f in sorted(glob.glob(os.path.join(root, 'apps/api/migrations/*.sql'))):
    sql = open(f).read()
    try: c.executescript(sql)
    except Exception as e: print('MIGRATION FAIL', os.path.basename(f), e); sys.exit(1)
c.execute('PRAGMA foreign_keys=ON')
node = f"""import {{buildOutlet}} from '{root}/scripts/demo-seed/generate.mjs'; const r=buildOutlet(process.argv[1],{now}); process.stdout.write(JSON.stringify({{stats:r.stats,statements:r.statements}}));"""
for k in keys:
    out = subprocess.run(['node', '--input-type=module', '-e', node, k], capture_output=True, text=True, cwd=root)
    if out.returncode: print(out.stderr[-1500:]); sys.exit(1)
    data = json.loads(out.stdout)
    c.execute('BEGIN')
    for i, s in enumerate(data['statements']):
        try: c.execute(s)
        except Exception as e:
            print(f'FAIL {k} stmt#{i}: {e}\n  {s[:420]}'); c.execute('ROLLBACK'); sys.exit(1)
    c.execute('COMMIT')
    st = data['stats']; print(k, {x: st[x] for x in ('statements', 'orders', 'orderItems', 'variants', 'refunds', 'serials', 'batches', 'bytes')})
print('foreign_key_check:', c.execute('PRAGMA foreign_key_check').fetchall()[:5])
# estimate rows written = table rows + index entries
tot = 0; per = {}
for (t,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'").fetchall():
    n = c.execute(f'select count(*) from "{t}"').fetchone()[0]
    if not n: continue
    idx = c.execute(f"select count(*) from sqlite_master where type='index' and tbl_name=?", (t,)).fetchone()[0]
    per[t] = n * (1 + idx); tot += per[t]
print('estimated rows written (insert only):', tot); print(sorted(per.items(), key=lambda x: -x[1])[:8])
if db_path != ':memory:': print('db at', db_path)

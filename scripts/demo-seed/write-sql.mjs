// Usage: node scripts/demo-seed/write-sql.mjs <outDir> [nowEpoch]  -> <outDir>/<outlet>.sql
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildOutlet, OUTLET_KEYS } from './generate.mjs';
const dir = process.argv[2]; if (!dir) throw new Error('outDir required');
const now = Number(process.argv[3] || Math.floor(Date.now() / 1000)); mkdirSync(dir, { recursive: true });
for (const k of OUTLET_KEYS) { const r = buildOutlet(k, now); writeFileSync(`${dir}/${k}.sql`, r.statements.join(';\n') + ';\n'); console.log(k, r.statements.length, 'statements', r.stats.orders, 'orders'); }

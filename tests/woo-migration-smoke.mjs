import {execFileSync} from 'node:child_process';
import {readdirSync,rmSync,mkdirSync} from 'node:fs';
import {join,resolve,basename} from 'node:path';
import assert from 'node:assert/strict';

/** Real Wrangler D1 additive migration rehearsal using a SEPARATE disposable database. */
const root=resolve(import.meta.dirname,'..');
const api=join(root,'apps/api'),migrations=join(api,'migrations');
const persist=join(root,'.wrangler/woo-legacy-migration-smoke');
rmSync(persist,{recursive:true,force:true});mkdirSync(persist,{recursive:true});
const all=readdirSync(migrations).filter(name=>/^\d{4}_.+\.sql$/.test(name)).sort();
const run=(args)=>execFileSync('pnpm',['exec','wrangler','d1','execute','storefront-dev','--local',
 '--persist-to',persist,...args],{cwd:api,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:45000});
const apply=(file)=>run(['--file',file]);
try{
 for(const migration of all.filter(n=>Number(n.slice(0,4))<=15))apply(join(migrations,migration));
 apply(join(root,'tests/fixtures/woo-legacy-seed.sql'));
 for(const migration of all.filter(n=>Number(n.slice(0,4))>=16))apply(join(migrations,migration));
 const result=run(['--command',`SELECT s.state AS state,m.state AS mapping_state,
  m.remote_product_id AS remote_id,m.remote_variation_id AS variation_id,
  b.quantity AS stock,o.stock_state AS old_order_state,
  (SELECT COUNT(*) FROM woo_outbox) AS outbox_count
  FROM woo_settings s JOIN woo_mappings m ON m.connection_id=s.connection_id
  JOIN stock_balances b ON b.variant_id=m.local_variant_id
  JOIN online_orders o ON o.connection_id=s.connection_id
  WHERE m.remote_product_id=301`,'--json']);
 for(const [name,pattern] of [
  ['old connection paused',/"state"\s*:\s*"paused"/],
  ['legacy mapping unapproved',/"mapping_state"\s*:\s*"pending"/],
  ['specific remote product ID',/"remote_id"\s*:\s*301/],
  ['legacy physical stock retained',/"stock"\s*:\s*4/],
  ['already applied online order preserved',/"old_order_state"\s*:\s*"applied"/],
  ['no unsolicited remote stock writes',/"outbox_count"\s*:\s*0/]
 ])assert.match(result,pattern,name);
 console.log('WooCommerce legacy populated D1 migration rehearsal passed:',all.length,'migrations');
}finally{
 rmSync(persist,{recursive:true,force:true});
}

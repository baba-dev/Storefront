import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CHECKS,parseFlag,migrationBaseline,audit} from './staging-l1.mjs';
import {inventory} from './d1-ops.mjs';

const SHA='0123456789abcdef0123456789abcdef01234567';
const history=(length=28)=>JSON.stringify([{success:true,results:
 inventory().slice(0,length).map(x=>({name:x.name}))}]);
const response=(value)=>JSON.stringify([{success:true,results:[{violations:value}]}]);
const clean=()=>Object.fromEntries(CHECKS.map(c=>[c.id,response(0)]));

test('L1 matches the historical 0028 prefix and reports every appended hashed migration',()=>{
 const p=migrationBaseline(history());
 assert.equal(p.appliedCount,28);
 assert.equal(p.pending.length,inventory().length-28);
 assert.deepEqual(p.pending.map(x=>x.name),inventory().slice(28).map(x=>x.name));
 assert.equal(p.pending[0].name,'0029_pos_core_settings.sql');
 assert.equal(p.pending[8].name,'0037_variant_scan_codes.sql');
 assert.equal(p.pending.at(-1).name,inventory().at(-1).name);
 assert.ok(p.pending.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)));
});
test('audit uses only fixed SELECT/CTE statements and never returns records or merchant identifiers',()=>{
 assert.equal(new Set(CHECKS.map(c=>c.id)).size,CHECKS.length);
 assert.ok(CHECKS.length>=15);
 for(const c of CHECKS){
  assert.match(c.id,/^[a-z][a-z0-9_]*$/);
  assert.match(c.sql,/^(SELECT|WITH)\b/);
  assert.ok(c.sql.endsWith(' AS violations'));
  assert.doesNotMatch(c.sql,/\b(INSERT|DELETE|DROP|ALTER|UPDATE|CREATE|REPLACE|PRAGMA)\b/i);
 }
 const result=audit(history(),clean(),SHA);
 assert.equal(result.decision,'DATA_PREFLIGHT_CLEAN');
 assert.equal(result.schema.pending.length,inventory().length-28);
 assert.deepEqual(result.schema.pending.map(x=>x.name),inventory().slice(28).map(x=>x.name));
 assert.equal(result.summary.failed_blockers,0);
 assert.equal(result.summary.review_required,0);
 assert.equal(result.mutation_performed,false);
 assert.equal(result.checks.every(c=>c.result==='PASS'),true);
 assert.doesNotMatch(JSON.stringify(result),/fixture-merchant|@example.com/);
});
test('migration-blocking SKU, stock, tenant and financial mismatch cannot pass',()=>{
 for(const checkId of ['scan_code_conflicts','duplicate_skus','duplicate_categories','transfer_movement_duplicates',
  'untracked_on_hand','valuation_seed_overflow','inventory_scope','movement_scope',
  'stock_ledger_mismatch','refund_scope','refund_total_excess','woo_multi_active',
  'open_registers']){
  const rows=clean();rows[checkId]=response(1);
  const report=audit(history(),rows,SHA);
  assert.equal(report.decision,'NO_GO',checkId);
  assert.equal(report.summary.failed_blockers,1,checkId);
  assert.equal(report.checks.find(x=>x.id===checkId)?.result,'FAIL',checkId);
 }
});
test('unresolved Woo and historical close anomalies require operator review',()=>{
 const rows=clean();rows.woo_dead_letters=response(1);
 rows.register_close_audit=response(1);
 const report=audit(history(),rows,SHA);
 assert.equal(report.decision,'REVIEW_REQUIRED');
 assert.equal(report.summary.failed_blockers,0);
 assert.equal(report.summary.review_required,2);
 assert.ok(report.checks.filter(x=>x.result==='FAIL').every(x=>x.remediation));
});
test('never treat remote data errors, empty or multirow responses as green',()=>{
 for(const value of ['not-json','{}',
  JSON.stringify([{success:false,results:[{violations:0}]}]),
  JSON.stringify([{success:true,results:[]}]),
  JSON.stringify([{success:true,results:[{violations:0},{violations:0}]}]),
  JSON.stringify([{success:true,results:[{violations:2}]}]),
  JSON.stringify([{success:true,results:[{violations:'0'}]}]),
  JSON.stringify([{success:true,results:[{violations:0,customer_id:'private'}]}]),
  JSON.stringify([{success:true,results:[{violations:null}]}])]){
  assert.throws(()=>parseFlag(value));
 }
 const missing=clean();delete missing.duplicate_skus;
 assert.throws(()=>audit(history(),missing,SHA),/Missing required D1 check/);
 assert.throws(()=>audit(history(),clean(),'bad'),/pinned main SHA/);
 assert.throws(()=>migrationBaseline(history(27)),/older than 0028/);
 assert.throws(()=>migrationBaseline(history(29).replace('0029_pos_core_settings.sql','0029_TAMPER.sql')),/diverged/);
});

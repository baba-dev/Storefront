/**
 * PR-L1: read-only, privacy-minimizing staging D1 migration readiness audit.
 * All SQL is fixed in this reviewed source. No schema writes, PII, row-level
 * details, or unbounded output; each query yields a single 0/1 indicator.
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inventory,parseRemote,planMigration} from './d1-ops.mjs';

const flag=(body)=>'SELECT CASE WHEN EXISTS ('+body+') THEN 1 ELSE 0 END AS violations';
export const CHECKS=Object.freeze([
 {id:'scan_code_conflicts',severity:'blocker',label:'Tenant scan-key collisions (0037 registry)',remediation:'Resolve conflicting scan codes with merchant approval before migration.',sql:flag("SELECT 1 FROM (SELECT organization_id,id AS variant_id,CASE WHEN length(trim(sku))=13 AND substr(trim(sku),1,1)='0' AND trim(sku) NOT GLOB '*[^0-9]*' THEN substr(trim(sku),2) ELSE lower(trim(sku)) END AS scan_key FROM variants WHERE sku IS NOT NULL AND trim(sku)<>'' UNION ALL SELECT organization_id,id,CASE WHEN length(trim(barcode))=13 AND substr(trim(barcode),1,1)='0' AND trim(barcode) NOT GLOB '*[^0-9]*' THEN substr(trim(barcode),2) ELSE lower(trim(barcode)) END FROM variants WHERE barcode IS NOT NULL AND trim(barcode)<>'') GROUP BY organization_id,scan_key HAVING COUNT(DISTINCT variant_id)>1")},
 {
  id:'open_registers',severity:'blocker',
  label:'Open register shifts',
  remediation:'Close and reconcile every register shift and pause all staging writers.',
  sql:flag('SELECT 1 FROM register_sessions WHERE closed_at IS NULL')
 },
 {
  id:'duplicate_skus',severity:'blocker',
  label:'Normalized tenant SKU collisions (0034 unique index)',
  remediation:'Review duplicate SKUs with each merchant; do not auto-rename or merge.',
  sql:flag("SELECT 1 FROM variants WHERE sku IS NOT NULL AND trim(sku)<>'' GROUP BY organization_id,lower(trim(sku)) HAVING COUNT(*)>1")
 },
 {
  id:'duplicate_categories',severity:'blocker',
  label:'Normalized tenant category collisions (0034 unique index)',
  remediation:'Resolve category collisions with explicit tenant-approved mapping before migrating.',
  sql:flag('SELECT 1 FROM categories GROUP BY organization_id,lower(trim(name)) HAVING COUNT(*)>1')
 },
 {
  id:'transfer_movement_duplicates',severity:'blocker',
  label:'Transfer movement key collisions (0031 unique index)',
  remediation:'Review the transfer movement ledger and reconcile duplicates without deleting audit history.',
  sql:flag("SELECT 1 FROM stock_movements WHERE reason IN ('transfer_sent','transfer_received') AND reference_id IS NOT NULL GROUP BY reason,reference_id,variant_id HAVING COUNT(*)>1")
 },
 {
  id:'untracked_on_hand',severity:'blocker',
  label:'Nonzero stock for untracked variants (0035 safety trigger)',
  remediation:'Reconcile every affected store and variant with the merchant before migration 0035.',
  sql:flag('SELECT 1 FROM stock_balances sb JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id WHERE v.track_stock=0 AND sb.quantity<>0')
 },
 {
  id:'valuation_seed_overflow',severity:'blocker',
  label:'Invalid or unsafe pre-0032 WAC seed values',
  remediation:'Resolve negative stock/cost or unsafe quantity-times-cost values before financial backfill.',
  sql:flag('SELECT 1 FROM stock_balances sb JOIN variants v ON v.id=sb.variant_id AND v.organization_id=sb.organization_id WHERE sb.quantity<0 OR v.cost_minor<0 OR (sb.quantity>0 AND v.cost_minor>0 AND sb.quantity>9007199254740991/v.cost_minor)')
 },
 {
  id:'inventory_scope',severity:'blocker',
  label:'Stock balances cross tenant/store/variant boundaries',
  remediation:'Investigate corrupted stock scope and reconcile on a documented recovery plan.',
  sql:flag('SELECT 1 FROM stock_balances b LEFT JOIN variants v ON v.id=b.variant_id LEFT JOIN stores s ON s.id=b.store_id WHERE v.id IS NULL OR s.id IS NULL OR v.organization_id<>b.organization_id OR s.organization_id<>b.organization_id')
 },
 {
  id:'movement_scope',severity:'blocker',
  label:'Stock movement ledger crosses tenant/store/variant boundaries',
  remediation:'Investigate invalid stock movement references; never silently discard entries.',
  sql:flag('SELECT 1 FROM stock_movements m LEFT JOIN variants v ON v.id=m.variant_id LEFT JOIN stores s ON s.id=m.store_id WHERE v.id IS NULL OR s.id IS NULL OR v.organization_id<>m.organization_id OR s.organization_id<>m.organization_id')
 },
 {
  id:'stock_ledger_mismatch',severity:'blocker',
  label:'Recorded on-hand inventory disagrees with stock movement ledger',
  remediation:'Reconcile movement history and physical stock before accounting-grade WAC backfill.',
  sql:"WITH totals AS (SELECT organization_id,store_id,variant_id,SUM(delta) AS qty FROM stock_movements GROUP BY organization_id,store_id,variant_id) "+
   "SELECT CASE WHEN EXISTS (SELECT 1 FROM stock_balances b LEFT JOIN totals m ON m.organization_id=b.organization_id AND m.store_id=b.store_id AND m.variant_id=b.variant_id WHERE b.quantity<>COALESCE(m.qty,0)) "+
   "OR EXISTS (SELECT 1 FROM totals m LEFT JOIN stock_balances b ON b.organization_id=m.organization_id AND b.store_id=m.store_id AND b.variant_id=m.variant_id WHERE b.variant_id IS NULL AND m.qty<>0) THEN 1 ELSE 0 END AS violations"
 },
 {
  id:'refund_scope',severity:'blocker',
  label:'Refunds associated with orders in a different tenant',
  remediation:'Investigate refund ledger tenancy; preserve immutable records.',
  sql:flag('SELECT 1 FROM refunds r LEFT JOIN orders o ON o.id=r.order_id WHERE o.id IS NULL OR o.organization_id<>r.organization_id')
 },
 {
  id:'refund_total_excess',severity:'blocker',
  label:'Aggregated refunds exceed original order total',
  remediation:'Reconcile excessive or duplicate refund records before financial certification.',
  sql:flag('SELECT 1 FROM refunds r JOIN orders o ON o.id=r.order_id AND o.organization_id=r.organization_id GROUP BY r.organization_id,r.order_id HAVING SUM(r.amount_minor)>MAX(o.total_minor)')
 },
 {
  id:'woo_multi_active',severity:'blocker',
  label:'Multiple active Woo stock writers in one tenant',
  remediation:'Pause duplicate WooCommerce active connections and reconcile ownership.',
  sql:flag("SELECT 1 FROM woo_settings WHERE state='active' GROUP BY organization_id HAVING COUNT(*)>1")
 },
 {
  id:'woo_mapping_scope',severity:'review',
  label:'Approved Woo mappings have unresolved or cross-tenant references',
  remediation:'Review approved mappings, local variants and fulfillment stores before activating Woo jobs.',
  sql:flag("SELECT 1 FROM woo_mappings m LEFT JOIN variants v ON v.id=m.local_variant_id "+
   "LEFT JOIN stores s ON s.id=m.fulfillment_store_id LEFT JOIN integration_connections c ON c.id=m.connection_id "+
   "WHERE m.state='approved' AND (m.local_variant_id IS NULL OR v.id IS NULL OR v.organization_id<>m.organization_id "+
   "OR c.id IS NULL OR c.organization_id<>m.organization_id OR (m.fulfillment_store_id IS NOT NULL AND (s.id IS NULL OR s.organization_id<>m.organization_id)))")
 },
 {
  id:'woo_dead_letters',severity:'review',
  label:'Unresolved Woo dead letters or dead jobs',
  remediation:'Triage Woo inbox, outbox, job failures and dead-letter ownership before storefront cutover.',
  sql:flag("SELECT 1 FROM woo_dead_letters WHERE redriven_at IS NULL UNION ALL SELECT 1 FROM woo_jobs WHERE state='dead' UNION ALL SELECT 1 FROM woo_outbox WHERE state='dead' UNION ALL SELECT 1 FROM sync_inbox WHERE state='dead'")
 },
 {
  id:'register_close_audit',severity:'review',
  label:'Missing or duplicate close audit events for historical shifts',
  remediation:'Review legacy close audit gaps separately; do not fabricate event history.',
  sql:flag("SELECT 1 FROM register_sessions rs WHERE rs.closed_at IS NOT NULL AND (SELECT COUNT(*) FROM audit_log a WHERE a.organization_id=rs.organization_id AND a.action='register.closed' AND a.target_id=rs.id)<>1")
 },
 {
  id:'register_cash_snapshot',severity:'review',
  label:'Closed shift cash snapshot arithmetic mismatch',
  remediation:'Reconcile any closed shift with a mismatched expected cash, variance or counted amount.',
  sql:flag('SELECT 1 FROM register_sessions WHERE closed_at IS NOT NULL AND expected_cash_at_close_minor IS NOT NULL AND cash_variance_at_close_minor IS NOT NULL AND (closing_cash_minor IS NULL OR closing_cash_minor-expected_cash_at_close_minor<>cash_variance_at_close_minor)')
 }
]);

export function migrationBaseline(historyRaw){
 const plan=planMigration(parseRemote(historyRaw),inventory());
 // These queries require the tables/triggers present in the 0028 schema.
 if(plan.appliedCount<28)throw Error('Staging schema is older than 0028; L1 checks require separate older-schema review');
 return plan;
}

export function parseFlag(raw){
 let payload;
 try{payload=JSON.parse(raw);}catch{throw Error('D1 audit response was not JSON');}
 const blocks=Array.isArray(payload)?payload:[payload];
 if(blocks.length!==1||blocks[0]?.success!==true||!Array.isArray(blocks[0]?.results)||
  blocks[0].results.length!==1)throw Error('D1 audit response failed or had unexpected shape');
 const row=blocks[0].results[0];
 if(!row||Object.keys(row).length!==1||![0,1].includes(row.violations))
  throw Error('D1 audit must return exactly one binary result');
 return row.violations;
}

export function audit(historyRaw,responses,sha){
 if(!/^[0-9a-f]{40}$/.test(sha))throw Error('Invalid pinned main SHA');
 const plan=migrationBaseline(historyRaw);
 const checks=CHECKS.map(check=>{
  const raw=responses[check.id];
  if(typeof raw!=='string')throw Error('Missing required D1 check: '+check.id);
  const violated=parseFlag(raw)===1;
  return {id:check.id,label:check.label,severity:check.severity,
   result:violated?'FAIL':'PASS',...violated?{remediation:check.remediation}:{}};
 });
 const blockers=checks.filter(c=>c.result==='FAIL'&&c.severity==='blocker').length;
 const reviews=checks.filter(c=>c.result==='FAIL'&&c.severity==='review').length;
 const decision=blockers?'NO_GO':reviews?'REVIEW_REQUIRED':'DATA_PREFLIGHT_CLEAN';
 return {
  kind:'staging-d1-l1-read-only',decision,main_sha:sha,
  performed_at:new Date().toISOString(),mutation_performed:false,
  schema:{applied_count:plan.appliedCount,latest_applied:plan.latestApplied,
   pending:plan.pending,migration_count:plan.migrationCount},
  summary:{checks:checks.length,failed_blockers:blockers,review_required:reviews},
  checks,not_certified:[
   'No live schema mutation, export/restore, R2 backup or Time Travel restore was performed.',
   'Live human-enforced traffic quiescence and GitHub environment approvals remain mandatory.',
   'L2 isolated full-export restore, checksum-verified private R2 backup, and financial acceptance remain outstanding.'
  ]
 };
}

function main(){
 const [command,...args]=process.argv.slice(2);
 if(command==='ids'){console.log(CHECKS.map(c=>c.id).join('\n'));return;}
 if(command==='sql'){
  const check=CHECKS.find(c=>c.id===args[0]);
  if(!check||args.length!==1)throw Error('Unknown audit check');
  console.log(check.sql+';');return;
 }
 if(command==='baseline'){
  if(args.length!==1)throw Error('usage: baseline <remote-history.json>');
  const plan=migrationBaseline(readFileSync(args[0],'utf8'));
  console.log('Read-only L1 baseline verified; pending migrations:',plan.pending.length);
  return;
 }
 if(command==='evaluate'){
  if(args.length!==4)throw Error('usage: evaluate <remote-history.json> <checks-dir> <main-sha> <safe-report.json>');
  const responses=Object.fromEntries(CHECKS.map(c=>[c.id,
   readFileSync(join(args[1],c.id+'.json'),'utf8')]));
  const result=audit(readFileSync(args[0],'utf8'),responses,args[2]);
  writeFileSync(args[3],JSON.stringify(result,null,2)+'\n',{mode:0o600});
  const summary=process.env.GITHUB_STEP_SUMMARY;
  if(summary){
   const rows=['### Staging D1 L1 preflight (read-only)', '', 
     'Result: **'+result.decision+'**', 
     'Pinned main: '+result.main_sha,
     'Applied migrations: '+result.schema.applied_count,
     'Pending migrations: '+result.schema.pending.length,'',
     '| Check | Severity | Result |','|---|---|---|',
     ...result.checks.map(c=>'| '+c.label+' | '+c.severity+' | '+c.result+' |'),
     '', 'No remote mutations or backups were performed by this audit.'];
   writeFileSync(summary,rows.join('\n')+'\n',{flag:'a'});
  }
  console.log('L1 READ-ONLY decision:',result.decision,
   'checks:',result.summary.checks,'blockers:',result.summary.failed_blockers,
   'review:',result.summary.review_required);
  if(result.decision!=='DATA_PREFLIGHT_CLEAN')process.exitCode=1;
  return;
 }
 throw Error('usage: ids | sql <id> | baseline <history.json> | evaluate <history.json> <checks-dir> <main-sha> <report.json>');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{main();}catch(error){console.error('L1 READ-ONLY NO-GO:',error.message);process.exitCode=1;}
}

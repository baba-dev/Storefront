import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync('.github/workflows/'+p,'utf8');

test('L1 workflow audits staging D1 read-only and produces only safe evidence',()=>{
 const l1=read('staging-l1-preflight.yml');
 assert.match(l1,/workflow_dispatch:/);
 assert.match(l1,/refs\/heads\/main/);
 assert.match(l1,/expected_main_sha/);
 assert.match(l1,/staging-l1\.mjs baseline/);
 assert.match(l1,/staging-l1\.mjs evaluate/);
 assert.match(l1,/staging-l1-read-only-evidence/);
 assert.match(l1,/group: staging-d1-and-deploy/);
 for(const forbidden of ['wrangler d1 migrations apply','d1 export','r2 object put',
  'r2 object get','time-travel restore']){
  assert.ok(!l1.includes(forbidden),'L1 must not run '+forbidden);
 }
 const gate=read('staging-d1-migrate.yml');
 assert.match(gate,/L1 read-only audit must be clean/);
 assert.ok(gate.indexOf('staging-l1.mjs evaluate') <
  gate.indexOf('d1 export'),'L1 must run before any database export');
 assert.ok(gate.indexOf('staging-l1.mjs evaluate') <
  gate.indexOf('wrangler d1 migrations apply'),'L1 must run before schema writes');
 const ci=read('ci.yml');
 assert.match(ci,/staging-l1-preflight\.yml/);
 assert.match(ci,/staging-l1\.test\.mjs/);
});

test('ordinary staging code deploy cannot run remote migrations or alternate branches',()=>{
 const d=read('deploy-staging.yml');
 assert.match(d,/branches:\s*\[main\]/);
 assert.doesNotMatch(d,/wrangler d1 migrations apply/);
 assert.match(d,/d1-ops\.mjs check/);
 assert.match(d,/refs\/heads\/main/);
});
test('schema mutations are separate, manually approved, backed up and verified',()=>{
 const m=read('staging-d1-migrate.yml');
 assert.match(m,/workflow_dispatch:/);
 assert.doesNotMatch(m,/on:\s*\n\s*push:/);
 for(const phrase of ['staging-db-change','APPLY_STAGING_D1_AFTER_BACKUP',
  'D1_CHANGE_CONTROL_ENABLED','expected_main_sha','STAGING_TRAFFIC_PAUSED','staging-quiescence.mjs','git ls-remote origin refs/heads/main','d1 export',
  'd1-restore-drill.py','r2 object put','r2 object get','cmp ',
  'wrangler d1 migrations apply','d1-ops.mjs check']){
  assert.ok(m.includes(phrase),'Missing mandatory migration gate '+phrase);
 }
});
test('daily backup stores only private R2 copy; never artifact-upload raw merchant SQL',()=>{
 const b=read('deploy-d1-backup.yml');
 assert.match(b,/r2 object put/);
 assert.match(b,/r2 object get/);
 assert.match(b,/d1-restore-drill.py/);
 assert.doesNotMatch(b,/d1-staging-export/);
 assert.match(b,/backup-evidence\.json/);
});
test('financial probes are opt-in on main and only use dedicated tenant secrets',()=>{
 const a=read('staging-acceptance.yml');
 assert.match(a,/staging-synthetic/);
 assert.match(a,/STAGING_FINANCIAL_PROBES_ENABLED/);
 assert.match(a,/EXPLICIT_SYNTHETIC_STAGING_CASH_ONLY/);
 assert.match(a,/refs\/heads\/main/);
});

test('backups cannot auto-export active merchant D1 or leak counts',()=>{
 const b=read('deploy-d1-backup.yml');
 assert.match(b,/STAGING_D1_EXPORT_WINDOW_ACK/);
 assert.match(b,/staging-quiescence\.mjs/);
 assert.match(read('staging-d1-migrate.yml'),/history-final\.json/);
 const acceptance=read('staging-acceptance.yml');
 assert.match(acceptance,/group: staging-d1-and-deploy/);
 assert.match(acceptance,/git ls-remote origin refs\/heads\/main/);
});

test('CI rehearses actual Wrangler local D1 export and SQL restore without remote credentials',()=>{
 const c=read('ci.yml');
 assert.match(c,/wrangler d1 export storefront-dev/);
 assert.match(c,/--local --output/);
 assert.match(c,/python3 tests\/d1-restore-drill\.py/);
});

test('manual migration captures D1 Time Travel recovery bookmark before mutation',()=>{
 const file=read('staging-d1-migrate.yml');
 const info=file.indexOf('wrangler d1 time-travel info');
 const apply=file.indexOf('wrangler d1 migrations apply');
 assert.ok(info>=0&&apply>info);
 assert.match(file,/Pre-change D1 Time Travel bookmark/);
 assert.match(file,/time-travel info storefront-staging \\\n\s*--config wrangler\.staging\.jsonc/);
});

test('L3 verifies exact release and rechecks the migration plan after backup',()=>{
 const d=read('deploy-staging.yml');assert.match(d,/RELEASE_SHA:\$GITHUB_SHA/);assert.match(d,/--expected-release/);
 const m=read('staging-d1-migrate.yml');assert.match(m,/cmp .*migration-plan\.json.*final-plan\.json/);assert.match(m,/--require-commerce/);
 assert.ok(m.indexOf('staging-post-migration.mjs')>m.indexOf('wrangler d1 migrations apply'));
 assert.match(read('staging-acceptance.yml'),/--expected-release/);
});

test('remote backup gates verify private dedicated destination before export and upload',()=>{
 for(const path of ['staging-d1-migrate.yml','deploy-d1-backup.yml']){
  const content=read(path);const first=content.indexOf('node tests/staging-backup-privacy.mjs');
  assert.ok(first>=0&&first<content.indexOf('wrangler d1 export'));
  const second=content.indexOf('node tests/staging-backup-privacy.mjs',first+1);
  assert.ok(second>first&&second<content.indexOf('wrangler r2 object put'));
 }
});

test('SQL files passed through wrangler --command never start a flag-like comment line',()=>{
 // `wrangler d1 execute --command "$(cat file.sql)"` parses a leading `--` comment as a CLI flag and aborts
 // (seen in staging migration run 50670013903). Every such call must strip full-line SQL comments.
 const files=['staging-d1-migrate.yml','staging-ops-monitor.yml'];
 let checked=0;
 for(const name of files){
  for(const line of read(name).split('\n')){
   const m=line.match(/--command "\$\((.*?)\)"/);
   if(!m)continue;
   checked+=1;
   assert.match(m[1],/^grep -v '\^\[\[:space:\]\]\*--' tests\/[\w.-]+\.sql$/,`${name}: strip SQL comment lines before --command: ${line.trim()}`);
  }
 }
 assert.equal(checked,2,'expected the post-migration and ops-monitor SQL calls to be covered');
});

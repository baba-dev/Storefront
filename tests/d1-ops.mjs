/**
 * PR-I: fail-closed migration inventory for deploy/migration gates.
 * Input is --json stdout from: wrangler d1 execute ... --remote
 * --command "SELECT name FROM d1_migrations ORDER BY id".
 * No remote writes here; no Cloudflare secrets.
 */
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {resolve,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const migrationDir=resolve('apps/api/migrations');
export function inventory(){
 const names=readdirSync(migrationDir).filter(n=>/^\d{4}_[a-z\d_-]+\.sql$/.test(n)).sort();
 if(names.length===0||new Set(names).size!==names.length)throw Error('Missing/duplicated migration files');
 for(let i=1;i<names.length;i++){
  if(Number(names[i].slice(0,4))!==Number(names[i-1].slice(0,4))+1)
   throw Error('Migration sequence has a gap: '+names[i-1]+' -> '+names[i]);
 }
 return names.map(name=>({name,sha256:createHash('sha256')
  .update(readFileSync(resolve(migrationDir,name))).digest('hex')}));
}
export function parseRemote(raw){
 let value;
 try{value=JSON.parse(raw)}catch{throw Error('Remote D1 response must be valid JSON; refusing schema deployment');}
 const blocks=Array.isArray(value)?value:[value];
 if(blocks.length!==1||!Array.isArray(blocks[0]?.results)||blocks[0]?.success===false)
  throw Error('Unexpected D1 --json response; refusing schema deployment');
 const rows=blocks[0].results;
 if(!rows.every(row=>row&&typeof row.name==='string'))throw Error('Malformed remote migrations');
 return rows.map(row=>row.name);
}
export function planMigration(applied,items){
 if(new Set(applied).size!==applied.length)throw Error('Duplicate applied D1 migrations');
 for(let i=0;i<applied.length;i++)
  if(applied[i]!==items[i]?.name)throw Error('Remote migration history diverged at entry '+(i+1));
 return {appliedCount:applied.length,latestApplied:applied.at(-1)??null,
  pending:items.slice(applied.length),migrationCount:items.length};
}
function main(){
 const [command,rawPath,...rest]=process.argv.slice(2);
 if(command==='inventory'){
  process.stdout.write(JSON.stringify({migrations:inventory()},null,2)+'\n');return;
 }
 if(command!=='check'||!rawPath)throw Error('usage: node tests/d1-ops.mjs check <remote-json> [--allow-pending] [--out <path>]');
 const info=planMigration(parseRemote(readFileSync(rawPath,'utf8')),inventory());
 const out=rest.indexOf('--out');
 if(out>=0){if(!rest[out+1])throw Error('Missing --out filename');
  writeFileSync(rest[out+1],JSON.stringify(info,null,2)+'\n',{mode:0o600});}
 if(info.pending.length&& !rest.includes('--allow-pending'))
  throw Error(info.pending.length+' pending D1 migrations; deploy blocked. Run approved staging-migration workflow first.');
 process.stdout.write('D1 migration history verified; applied='+info.appliedCount+' pending='+info.pending.length+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{main()}catch(e){console.error('D1 SAFETY: '+e.message);process.exitCode=1;}
}

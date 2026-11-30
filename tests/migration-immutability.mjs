/**
 * Existing merged D1 migration files are append-only. Only NEW .sql files
 * may enter a PR; editing an already-applied file is unreviewable drift.
 * CI calls with exact base SHA and head from GitHub, never with untrusted shell.
 */
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function verifyChangedPaths(changes){
 for(const item of changes){
  const [status,path]=item.split('\t');
  if(!path?.startsWith('apps/api/migrations/'))continue;
  if(!path.endsWith('.sql')||status!=='A')
   throw Error('Existing D1 migration changed/deleted/renamed: '+path);
 }
}
function main(){
 const [base,head]=process.argv.slice(2);
 if(!/^[a-f0-9]{40}$/i.test(base??'')||!/^[a-f0-9]{40}$/i.test(head??''))
  throw Error('Exact 40-digit base/head git commit SHAs required');
 const output=execFileSync('git',['diff','--name-status','--no-renames',base,head,'--','apps/api/migrations/'],{encoding:'utf8'});
 verifyChangedPaths(output.trim()?output.trim().split('\n'):[]);
 console.log('Immutable D1 migration review passed');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{main()}catch(e){console.error('MIGRATION HISTORY:',e.message);process.exitCode=1;}
}

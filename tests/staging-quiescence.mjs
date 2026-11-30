/** Protect the D1 migration window from an obviously active register. */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function openShifts(raw){
 let parsed;
 try{parsed=JSON.parse(raw)}catch{throw Error('D1 register quiescence is not valid JSON');}
 const blocks=Array.isArray(parsed)?parsed:[parsed];
 if(blocks.length!==1||blocks[0]?.success===false||blocks[0]?.results?.length!==1)
  throw Error('Unexpected D1 register quiescence result');
 const n=blocks[0].results[0]?.openSessions;
 if(!Number.isSafeInteger(n)||n<0)throw Error('Invalid open register count');
 return n;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  if(!process.argv[2])throw Error('Missing D1 JSON output path');
  const n=openShifts(readFileSync(process.argv[2],'utf8'));
  if(n!==0)throw Error(n+' register shift(s) still open; close them and pause staging writes before backup/migration');
  console.log('D1 staging register quiescence verified');
 }catch(e){console.error('MIGRATION QUIESCENCE:',e.message);process.exitCode=1;}
}

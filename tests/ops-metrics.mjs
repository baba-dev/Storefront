/** Read-only D1 aggregate anomaly gate. Never emit merchant identifiers. */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function inspect(raw){
 let parsed;
 try{parsed=JSON.parse(raw);}catch{throw Error('Malformed D1 aggregate JSON');}
 const groups=Array.isArray(parsed)?parsed:[parsed];
 if(groups.length!==1||groups[0]?.success===false||groups[0]?.results?.length!==1)
  throw Error('Expected exactly one successful D1 aggregate');
 const row=groups[0].results[0];
 const names=['reviewedSessions','closeAuditAnomalies','cashSnapshotDrift',
  'deadWooJobs','deadWooOutbox','deadWooInbox'];
 const metrics={};
 for(const k of names){
  if(!Number.isSafeInteger(row[k])||row[k]<0)throw Error('Invalid aggregate '+k);
  metrics[k]=row[k];
 }
 return metrics;
}
export function evaluate(metrics){
 const failures=[];
 if(metrics.closeAuditAnomalies>0)failures.push('shift close audit anomalies');
 if(metrics.cashSnapshotDrift>0)failures.push('closed cash snapshots drifted');
 // Nonzero dead letters are actionable; do not suppress recurrent operational incidents.
 if(metrics.deadWooJobs+metrics.deadWooOutbox+metrics.deadWooInbox>0)
  failures.push('WooCommerce dead letters');
 return failures;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const path=process.argv[2];if(!path)throw Error('Provide Wrangler aggregate JSON');
  const metrics=inspect(readFileSync(path,'utf8'));const failures=evaluate(metrics);
  console.log(JSON.stringify({sampleSize:metrics.reviewedSessions,
   anomalies:metrics.closeAuditAnomalies,
   snapshotDrift:metrics.cashSnapshotDrift,
   wooDead:metrics.deadWooJobs+metrics.deadWooOutbox+metrics.deadWooInbox}));
  if(failures.length)throw Error('Staging financial monitor requires review: '+failures.join(', '));
 }catch(e){console.error('D1 MONITOR:',e.message);process.exitCode=1;}
}

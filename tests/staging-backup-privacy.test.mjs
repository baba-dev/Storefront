import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkBackupPrivacy} from './staging-backup-privacy.mjs';
const cfg={account:'a'.repeat(32),token:'fixture-token',bucket:'storefront-staging-backups'};
const fetcher=(managed,custom)=>async url=>({ok:true,json:async()=>({success:true,result:url.endsWith('/managed')?managed:custom})});
test('only dedicated verified-private bucket is accepted',async()=>{
 assert.deepEqual(await checkBackupPrivacy({...cfg,fetcher:fetcher({enabled:false},{domains:[]})}),{privateVerified:true,bucket:cfg.bucket});
 for(const [managed,custom] of [[{enabled:true},{domains:[]}],[{enabled:false},{domains:[{enabled:false}]}],[{},{domains:[]}],[{enabled:false},{}]]){
  await assert.rejects(checkBackupPrivacy({...cfg,fetcher:fetcher(managed,custom)}));
 }
 await assert.rejects(checkBackupPrivacy({...cfg,bucket:'menuminute-backups',fetcher:()=>{throw Error('must not fetch')}}),/configuration/);
 await assert.rejects(checkBackupPrivacy({...cfg,fetcher:async()=>({ok:false})}),/denied/);
});

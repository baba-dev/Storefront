/** Fail closed before exporting merchant SQL. Fixed account API and dedicated bucket only. */
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

export async function checkBackupPrivacy({account,token,bucket,fetcher=fetch}) {
 if(!/^[0-9a-f]{32}$/.test(account??'')||typeof token!=='string'||!token||
    bucket!=='storefront-staging-backups')throw Error('Dedicated staging backup configuration is missing or invalid');
 const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/r2/buckets/'+bucket+'/domains/';
 async function query(path){
  const response=await fetcher(base+path,{method:'GET',redirect:'error',
   headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Backup privacy API denied or unavailable');
  const envelope=await response.json();
  if(envelope?.success!==true||!envelope.result)throw Error('Invalid backup privacy response');
  return envelope.result;
 }
 const [managed,custom]=await Promise.all([query('managed'),query('custom')]);
 if(managed.enabled!==false||!Array.isArray(custom.domains)||custom.domains.length!==0)
  throw Error('Backup bucket must have public access disabled and no custom domains');
 return {privateVerified:true,bucket};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 checkBackupPrivacy({account:process.env.CLOUDFLARE_ACCOUNT_ID,token:process.env.CLOUDFLARE_API_TOKEN,
  bucket:process.env.STAGING_BACKUP_BUCKET}).then(()=>console.log('Dedicated R2 backup privacy: PASS'))
 .catch(()=>{console.error('Dedicated R2 backup privacy check failed; no export permitted');process.exitCode=1;});
}

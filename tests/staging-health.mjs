/**
 * Safe bounded staging probe. No write endpoints, cookies or credentials.
 * Prints only health timing/error counts. Never accepts arbitrary external URLs.
 */
import {performance} from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
export function validateTarget(url,allowLocal=false){
 const u=new URL(url);
 if(u.origin==='https://pos.bababuilds.com'&&u.pathname==='/'&& !u.search&&!u.hash)return u.origin;
 if(allowLocal&&['http://127.0.0.1:8787','http://localhost:8787'].includes(u.origin)
    &&u.pathname==='/'&&!u.search&&!u.hash)return u.origin;
 throw Error('Refusing probe outside pinned staging origin');
}
export function quantile(values,p){
 if(!values.length)return Infinity;
 const sorted=[...values].sort((a,b)=>a-b);
 return sorted[Math.ceil(sorted.length*p)-1];
}
export async function probe({origin='https://pos.bababuilds.com',requests=12,concurrency=3,
 maxP95Ms=2500,expectedRelease,allowLocal=false,fetcher=fetch}={}){
 const base=validateTarget(origin,allowLocal);
 if(expectedRelease!==undefined&&!/^[0-9a-f]{40}$/.test(expectedRelease))throw Error('Invalid expected release SHA');
 if(!Number.isInteger(requests)||requests<2||requests>100||
    !Number.isInteger(concurrency)||concurrency<1||concurrency>5||
    !Number.isFinite(maxP95Ms)||maxP95Ms<100||maxP95Ms>20000)
  throw Error('Invalid bounded probe configuration');
 let idx=0;const samples=[],failures=[];
 async function get(path){
  const before=performance.now();
  const response=await fetcher(base+path,{
   method:'GET',redirect:'error',cache:'no-store',
   signal:AbortSignal.timeout(5000),headers:{Accept:'application/json'}
  });
  const ms=Math.round(performance.now()-before);
  if(!response.ok)throw Error(path+' HTTP '+response.status);
  const json=await response.json();
  if(path==='/api/health'&&(json.status!=='ok'||json.database!=='connected'))
   throw Error('Database health not OK');
  if(path==='/api/v1/meta'&&(json.data?.service!=='storefront'
    ||(base==='https://pos.bababuilds.com'&&json.data?.runtimeEnvironment!=='staging')
    ||(expectedRelease!==undefined&&json.data?.releaseSha!==expectedRelease)
    ||json.data?.productionReady!==false||json.data?.integratedPaymentsEnabled!==false))
   throw Error('Unexpected staging service metadata or runtime environment');
  return ms;
 }
 await Promise.all(Array.from({length:concurrency},async()=>{
  while(idx<requests){
   const mine=idx++;
   try{samples.push(await get(mine%6===0?'/api/v1/meta':'/api/health'));}
   catch(e){failures.push(String(e.message??e));}
  }
 }));
 const p95=Math.round(quantile(samples,0.95));
 const p99=Math.round(quantile(samples,0.99));
 const report={requests,failures:failures.length,p95Ms:Number.isFinite(p95)?p95:null,
  p99Ms:Number.isFinite(p99)?p99:null,expectedRelease:expectedRelease??null,
  maxP95Ms,sampleCount:samples.length};
 console.log(JSON.stringify(report));
 if(failures.length||p95>maxP95Ms)throw Error('Staging probe breached availability/latency gate');
 return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const arg=process.argv.slice(2);
 const get=(k,def)=>{const i=arg.indexOf(k);return i>=0?arg[i+1]:def};
 probe({origin:get('--origin','https://pos.bababuilds.com'),
  requests:Number(get('--requests','12')),
  concurrency:Number(get('--concurrency','3')),
  maxP95Ms:Number(get('--p95','2500')),
  expectedRelease:get('--expected-release',undefined),
  allowLocal:process.env.STOREFRONT_LOCAL_PROBE==='1'
 }).catch(e=>{console.error('STAGING PROBE FAILED:',e.message);process.exitCode=1;});
}

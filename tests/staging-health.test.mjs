import {test} from 'node:test';
import assert from 'node:assert/strict';
import {quantile,probe,validateTarget} from './staging-health.mjs';
test('staging target pinned; no public arbitrary URL',()=>{
 assert.equal(validateTarget('https://pos.bababuilds.com/'),'https://pos.bababuilds.com');
 for(const url of ['https://pos.bababuilds.com.evil.test/','https://example.com/',
  'http://pos.bababuilds.com/','https://pos.bababuilds.com/api/health']){
  assert.throws(()=>validateTarget(url));
 }
});
test('p95 is deterministic',()=>{assert.equal(quantile([1,2,3,4,5],0.95),5);});
test('bounded probe accepts expected responses and rejects unhealthy database',async()=>{
 const good=async url=>({ok:true,json:async()=>url.endsWith('/api/health')?
  {status:'ok',database:'connected'}:{data:{service:'storefront',runtimeEnvironment:'staging',productionReady:false,integratedPaymentsEnabled:false}}});
 const report=await probe({requests:6,concurrency:2,maxP95Ms:2000,fetcher:good});
 assert.equal(report.failures,0);
 await assert.rejects(probe({requests:2,concurrency:1,maxP95Ms:2000,
  fetcher:async()=>({ok:true,json:async()=>({status:'degraded'})})}));
});

test('exact release verification refuses old or missing releases',async()=>{
 const sha='a'.repeat(40);
 const response=releaseSha=>async url=>({ok:true,json:async()=>url.endsWith('/api/health')?{status:'ok',database:'connected'}:{data:{service:'storefront',runtimeEnvironment:'staging',productionReady:false,integratedPaymentsEnabled:false,releaseSha}}});
 await probe({requests:2,expectedRelease:sha,fetcher:response(sha)});
 for(const release of [undefined,'b'.repeat(40)])await assert.rejects(probe({requests:2,expectedRelease:sha,fetcher:response(release)}));
 await assert.rejects(probe({expectedRelease:'main',fetcher:response(sha)}));
});

import { Hono } from 'hono';
import { ApiFailure,type AppEnv } from './types';
import { authenticated } from './security';
import auth from './auth';
import wallet from './wallet';
import catalog from './catalog';
import sales from './sales';
import reports,{runReportSchedules} from './reports';
import {sendText,mailConfigured} from './email';
import { woo, webhook } from './woocommerce';
import billing from './billing';
import media from './media';
import purchasing from './purchasing';
import offlineRecovery from './offline-recovery';
import inventoryIntelligence from './inventory-intelligence';
import {receiptShares,publicReceipts} from './receipt-shares';
import {displayPairs,publicDisplays} from './display-pairs';
import {shopAdmin} from './shop-admin';
import {shopOrderAdmin} from './shop-order-admin';
import {shopPublic} from './shop-public';
import {shopOrders} from './shop-orders';
import {sweepWoo} from './woo-runner';

const app = new Hono<AppEnv>();

app.use('/api/*', async (c,next) => {
 await next();
 // Only the public shop catalogue may opt in to caching; everything else stays no-store.
 if(!c.res.headers.get('Cache-Control')?.startsWith('public,'))c.header('Cache-Control','no-store');
 c.header('X-Content-Type-Options','nosniff');
 c.header('Referrer-Policy','strict-origin-when-cross-origin');
 c.header('X-Frame-Options','DENY');
});
app.get('/api/health',async c=>{
 try {
  const row=await c.env.DB.prepare('SELECT 1 AS ok').first<{ok:number}>();
  return c.json({status:row?.ok===1?'ok':'degraded',database:row?.ok===1?'connected':'unavailable'},row?.ok===1?200:503);
 } catch {return c.json({status:'degraded',database:'unavailable'},503);}
});
app.get('/api/v1/meta',c=>c.json({data:{service:'storefront',version:'0.2.0',stage:'implementation',
  runtimeEnvironment:c.env.APP_ENV==='staging'?'staging':c.env.APP_ENV==='development'?'development':'production',
  releaseSha:/^[0-9a-f]{40}$/.test(c.env.RELEASE_SHA??'')?c.env.RELEASE_SHA:null,
  productionReady:false,commerceEnabled:true,integratedPaymentsEnabled:false}}));

app.route('/api/v1',auth);
app.route('/api/v1',webhook);
app.route('/api/v1',publicReceipts);
app.route('/api/v1',publicDisplays);
app.route('/api/v1',shopPublic);
app.route('/api/v1',shopOrders);
// Protect catalog and commerce routes independently, even if auth module changes.
const commerce=new Hono<AppEnv>();
commerce.use('*',authenticated);
commerce.route('/',wallet);
commerce.route('/',catalog);
commerce.route('/',sales);
commerce.route('/',reports);
commerce.route('/',woo);
commerce.route('/',billing);
commerce.route('/',media);
commerce.route('/',purchasing);
commerce.route('/',offlineRecovery);
commerce.route('/',inventoryIntelligence);
commerce.route('/',receiptShares);
commerce.route('/',displayPairs);
commerce.route('/',shopAdmin);
commerce.route('/',shopOrderAdmin);
app.route('/api/v1',commerce);

app.onError((error,c)=>{
 if(error instanceof ApiFailure)return c.json({error:{code:error.code,message:error.message,details:error.details}},error.status);
 // Do not leak SQL, session hashes or integration secrets.
 console.error('api_error',error instanceof Error?error.name:'unknown');
 return c.json({error:{code:'INTERNAL_ERROR',message:'Unexpected server error.',details:[]}},500);
});
app.notFound(c=>c.json({error:{code:'NOT_FOUND',message:'Route not found.',details:[]}},404));
// Cron is opt-in at deployment; no remote connector runs unless explicitly activated.
export default {
 fetch:(request:Request,env:AppEnv['Bindings'],ctx:ExecutionContext)=>app.fetch(request,env,ctx),
 scheduled:(_event:ScheduledEvent,env:AppEnv['Bindings'],ctx:ExecutionContext)=>{
  ctx.waitUntil(sweepWoo(env));
  // Emailed reports only run once a mail provider is configured; nothing is sent otherwise.
  if(mailConfigured(env))ctx.waitUntil(runReportSchedules(env,(to,subject,text)=>sendText(env,to,subject,text)).catch(()=>0));
 }
};

import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {routePolicy} from './route-policy.mjs';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const modules=['wallet','auth','catalog','sales','purchasing','woocommerce','media','billing','offline-recovery','receipt-shares','display-pairs','inventory-intelligence','shop-admin','shop-order-admin','shop-public','shop-orders','reports'];
const declared=new Set();
for(const file of modules){
 const source=readFileSync(join(root,'apps/api/src',file+'.ts'),'utf8');
 const regex=/\b(?:wallet|auth|catalog|sales|purchasing|woo|webhook|media|billing|recovery|receiptShares|publicReceipts|displayPairs|publicDisplays|inventoryIntelligence|shopAdmin|shopOrderAdmin|shopPublic|shopOrders|reports)\.(get|post|patch|put|delete)\('([^']+)'/g;
 const routes=[...source.matchAll(regex)];
 for(const [i,match] of routes.entries()){
  const key=match[1].toUpperCase()+' '+match[2];
  if(declared.has(key))throw new Error('Duplicate route declaration '+key);
  declared.add(key);
  const policy=routePolicy[key];
  if(policy===undefined)continue; // missing is reported below
  if(policy==='session'||policy==='public')continue;
  // Cashiers may read only their own orders; these have an additional
  // conditional permission and ownership gate, tested over real HTTP.
  if(['GET /orders','GET /orders/:id','GET /orders/:id/receipt'].includes(key))continue;
  const end=routes[i+1]?.index??source.length;
  const handler=source.slice(match.index,end);
  const found=/requirePermission\(c,'([^']+)'\)/.exec(handler)?.[1];
  if(found!==policy){
   throw new Error('Authorization mismatch on '+key+': manifest='+policy+' handler='+String(found));
  }
 }
}
const approved=new Set(Object.keys(routePolicy));
const missing=[...declared].filter(key=>!approved.has(key));
const outdated=[...approved].filter(key=>!declared.has(key));
if(missing.length||outdated.length){
 console.error({missingFromPolicy:missing,stalePolicyEntries:outdated});
 process.exit(1);
}
if(declared.size<65)throw new Error('Route inventory unexpectedly small: '+declared.size);
console.log('Route authorization inventory covers '+declared.size+' declared HTTP endpoints.');

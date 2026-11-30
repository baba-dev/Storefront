import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {routePolicy} from './route-policy.mjs';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const modules=['auth','catalog','sales','purchasing','woocommerce','media','billing'];
const declared=new Set();
for(const file of modules){
 const source=readFileSync(join(root,'apps/api/src',file+'.ts'),'utf8');
 const regex=/\b(?:auth|catalog|sales|purchasing|woo|webhook|media|billing)\.(get|post|patch|put|delete)\('([^']+)'/g;
 for(const match of source.matchAll(regex)){
  const key=match[1].toUpperCase()+' '+match[2];
  if(declared.has(key))throw new Error('Duplicate route declaration '+key);
  declared.add(key);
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

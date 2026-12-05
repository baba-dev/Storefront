import {readFileSync} from 'node:fs';
import {parseFlag} from './staging-l1.mjs';
const path=process.argv[2];
if(!path||parseFlag(readFileSync(path,'utf8'))!==0)throw Error('Post-migration commerce integrity gate failed');
console.log('Post-migration commerce integrity: PASS');

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyChangedPaths} from './migration-immutability.mjs';
test('new migrations are append-only',()=>{
 assert.doesNotThrow(()=>verifyChangedPaths(['A\tapps/api/migrations/0029_new_guard.sql']));
});
test('modifying, deleting or renaming earlier migration fails',()=>{
 for(const status of ['M','D','R100']){
  assert.throws(()=>verifyChangedPaths([status+'\tapps/api/migrations/0013_refund_register_guards.sql']));
 }
});

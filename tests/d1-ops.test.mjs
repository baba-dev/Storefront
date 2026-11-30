import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventory,parseRemote,planMigration} from './d1-ops.mjs';
test('local migration inventory is consecutive and hashed',()=>{
 const entries=inventory();
 assert.ok(entries.length>=28);
 assert.equal(entries[0].name,'0001_core.sql');
 assert.ok(entries.every(x=>/^[a-f0-9]{64}$/.test(x.sha256)));
});
test('remote schema must exactly match local prefix',()=>{
 const files=inventory(),names=files.slice(0,-1).map(x=>x.name);
 const applied=parseRemote(JSON.stringify([{success:true,results:names.map(name=>({name}))}]));
 const plan=planMigration(applied,files);
 assert.equal(plan.pending.length,1);
 assert.equal(plan.pending[0].name,files.at(-1).name);
 assert.deepEqual(planMigration(files.map(x=>x.name),files).pending,[]);
});
test('reject tampered, unknown, duplicate or malformed migration history',()=>{
 const files=inventory(),valid=files.map(x=>x.name);
 assert.throws(()=>planMigration([...valid.slice(0,-1),'unknown.sql'],files),/diverged/);
 assert.throws(()=>planMigration([valid[0],valid[0]],files),/Duplicate/);
 assert.throws(()=>planMigration(valid.slice(1),files),/diverged/);
 assert.throws(()=>parseRemote('{}'),/Unexpected/);
 assert.throws(()=>parseRemote('not-json'),/JSON/);
});

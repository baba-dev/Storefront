import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspect,evaluate} from './ops-metrics.mjs';
const normal={reviewedSessions:6,closeAuditAnomalies:0,cashSnapshotDrift:0,
 deadWooJobs:0,deadWooOutbox:0,deadWooInbox:0};
test('healthy financial aggregate passes',()=>{
 const parsed=inspect(JSON.stringify([{success:true,results:[normal]}]));
 assert.deepEqual(evaluate(parsed),[]);
});
test('audit drift and queue dead letters produce failures',()=>{
 const result=inspect(JSON.stringify([{success:true,results:[{...normal,
  closeAuditAnomalies:1,cashSnapshotDrift:2,deadWooOutbox:3}]}]));
 assert.equal(evaluate(result).length,3);
});
test('malformed, negative or incomplete aggregate fails closed',()=>{
 assert.throws(()=>inspect('{}'));
 assert.throws(()=>inspect(JSON.stringify([{success:true,results:[{...normal,deadWooJobs:-1}]}])));
});

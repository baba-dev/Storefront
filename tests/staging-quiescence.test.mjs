import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openShifts} from './staging-quiescence.mjs';
test('no open register permits manual migration preflight',()=>{
 assert.equal(openShifts(JSON.stringify([{success:true,results:[{openSessions:0}]}])),0);
});
test('active register and malformed response cannot silently pass',()=>{
 assert.equal(openShifts(JSON.stringify([{success:true,results:[{openSessions:2}]}])),2);
 assert.throws(()=>openShifts('invalid'));
 assert.throws(()=>openShifts(JSON.stringify([{success:true,results:[{}]}])));
});

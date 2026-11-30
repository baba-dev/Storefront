import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {clearDrawerPending,findUnconfirmedClose,readDrawerPending,stageDrawerPending,
 type PendingDrawerMovement,type PendingDrawerClose} from './cash-requests';

const scope={accountId:'owner-a',organizationId:'org-a',sessionId:'shift-a'};
const movement:PendingDrawerMovement={
 idempotencyKey:'cash-uuid-1',sessionId:scope.sessionId,
 amountMinor:-1200,reason:'Cash bank drop'
};
const closing:PendingDrawerClose={
 idempotencyKey:'close-uuid-1',sessionId:scope.sessionId,registerId:'register-a',
 countedCashMinor:8800,notes:'Drawer counted'
};
beforeEach(()=>{localStorage.clear();});
afterEach(()=>{vi.restoreAllMocks();});

describe('write-ahead register mutation references',()=>{
 it('keeps the original body and key through reload and permits only exact replay',()=>{
  stageDrawerPending('movement',scope,movement);
  expect(readDrawerPending<PendingDrawerMovement>('movement',scope)).toEqual(movement);
  expect(()=>stageDrawerPending('movement',scope,movement)).not.toThrow();
  expect(()=>stageDrawerPending('movement',scope,{...movement,amountMinor:-1800}))
   .toThrow(/Unresolved/);
  expect(()=>stageDrawerPending('movement',scope,{...movement,idempotencyKey:'another'}))
   .toThrow(/Unresolved/);
  clearDrawerPending('movement',scope);
  expect(readDrawerPending('movement',scope)).toBeNull();
 });
 it('never exposes another user, tenant or shift journal',()=>{
  stageDrawerPending('movement',scope,movement);
  expect(readDrawerPending('movement',{...scope,accountId:'other'})).toBeNull();
  expect(readDrawerPending('movement',{...scope,organizationId:'other'})).toBeNull();
  expect(readDrawerPending('movement',{...scope,sessionId:'other'})).toBeNull();
 });
 it('fails closed if local storage refuses to commit the reference',()=>{
  vi.spyOn(Storage.prototype,'setItem').mockImplementationOnce(()=>{throw Error('QuotaExceededError');});
  expect(()=>stageDrawerPending('movement',scope,movement)).toThrow();
  expect(readDrawerPending('movement',scope)).toBeNull();
 });
 it('recovers an unresolved previous close only for its account, organization and register',()=>{
  stageDrawerPending('close',scope,closing);
  expect(findUnconfirmedClose(scope.accountId,scope.organizationId,'register-a')).toEqual(closing);
  expect(findUnconfirmedClose('other',scope.organizationId,'register-a')).toBeNull();
  expect(findUnconfirmedClose(scope.accountId,'other','register-a')).toBeNull();
  expect(findUnconfirmedClose(scope.accountId,scope.organizationId,'register-b')).toBeNull();
  clearDrawerPending('close',scope);
  expect(findUnconfirmedClose(scope.accountId,scope.organizationId,'register-a')).toBeNull();
 });
});

import {beforeEach,describe,expect,it} from 'vitest';
import {offlineDB,putPendingReturn,listPendingReturns,finishPendingReturn,purgeOfflineAccount} from './offline-db';
const scope={accountId:'return-a',organizationId:'return-org'};
const order={id:'order',number:'R-1'};
const body={idempotencyKey:'refund-1',lines:[{quantity:1,restock:false}]};
beforeEach(async()=>{await offlineDB.pendingReturns.clear();});
describe('durable refund journal',()=>{
 it('keeps immutable payload and rejects a second reference for same order',async()=>{
  const first=await putPendingReturn(scope,order,body);
  await expect(putPendingReturn(scope,order,{...body,idempotencyKey:'other'})).rejects.toThrow('unresolved refund');
  expect(await putPendingReturn(scope,order,body)).toEqual(first);
  expect(await listPendingReturns(scope.accountId,'another')).toEqual([]);
  expect(await listPendingReturns('another',scope.organizationId)).toEqual([]);
  await purgeOfflineAccount(scope.accountId);
  expect((await listPendingReturns(scope.accountId))[0]?.bodyJson).toBe(JSON.stringify(body));
  await finishPendingReturn({...first,idempotencyKey:'other'});expect(await listPendingReturns(scope.accountId)).toHaveLength(1);
  await finishPendingReturn(first);expect(await listPendingReturns(scope.accountId)).toHaveLength(0);
 });
});

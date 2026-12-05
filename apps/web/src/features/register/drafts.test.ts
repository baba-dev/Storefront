
import {beforeEach,describe,expect,it} from 'vitest';
import {offlineDB,saveCurrentCart,loadCurrentCart,listHeldCarts,transitionCartDraft,type Scope} from '../../lib/offline-db';
const scope:Required<Scope>={accountId:'draft-a',organizationId:'draft-o',storeId:'draft-s',registerId:'draft-r'};
const other={...scope,registerId:'other'};
const a={lines:[{variantId:'a'}],customer:null,orderDiscount:null};
const b={lines:[{variantId:'b'}],customer:null,orderDiscount:null};
beforeEach(async()=>{await offlineDB.drafts.clear();});
describe('atomic scoped cart drafts',()=>{
 it('holds current, then swaps current and held in one transaction',async()=>{
  await saveCurrentCart(scope,a);
  await transitionCartDraft(scope,{previous:{id:'a',label:'a',data:a}});
  expect(await loadCurrentCart(scope)).toBeNull();
  const held=(await listHeldCarts(scope))[0]!;
  await saveCurrentCart(scope,b);
  expect(await transitionCartDraft(scope,{previous:{id:'b',label:'b',data:b},resumeKey:held.key})).toEqual(a);
  expect(await loadCurrentCart(scope)).toEqual(a);
  expect((await listHeldCarts(scope)).map(x=>JSON.parse(x.dataJson))).toEqual([b]);
 });
 it('rejects wrong register and missing held cart without deleting current',async()=>{
  await saveCurrentCart(scope,a);
  await transitionCartDraft(other,{previous:{id:'b',label:'b',data:b}});
  const held=(await listHeldCarts(other))[0]!;
  await expect(transitionCartDraft(scope,{resumeKey:held.key})).rejects.toThrow('HELD_CART_SCOPE_OR_MISSING');
  expect(await loadCurrentCart(scope)).toEqual(a);
  expect(await listHeldCarts(other)).toHaveLength(1);
  await expect(transitionCartDraft(scope,{resumeKey:'missing'})).rejects.toThrow();
  expect(await loadCurrentCart(scope)).toEqual(a);
 });
 it('refuses empty transitions without deleting the current draft',async()=>{
  await saveCurrentCart(scope,a);
  await expect(transitionCartDraft(scope,{})).rejects.toThrow('EMPTY_DRAFT_TRANSITION');
  expect(await loadCurrentCart(scope)).toEqual(a);
 });
 it('does not overwrite existing held drafts on duplicate keys',async()=>{
  await transitionCartDraft(scope,{previous:{id:'same',label:'a',data:a}});
  await saveCurrentCart(scope,b);
  await expect(transitionCartDraft(scope,{previous:{id:'same',label:'b',data:b}})).rejects.toThrow();
  expect(await loadCurrentCart(scope)).toEqual(b);
  expect(JSON.parse((await listHeldCarts(scope))[0]!.dataJson)).toEqual(a);
 });
});

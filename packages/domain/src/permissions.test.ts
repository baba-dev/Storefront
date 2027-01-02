import {describe,it,expect} from 'vitest';
import {can,permissions,roles} from './permissions';
describe('complete canonical role-permission matrix',()=>{
 const policy:Record<string,readonly string[]>={
  owner:permissions,
  manager:permissions.filter(p=>p!=='billing:manage'),
  cashier:['credit:read','catalog:read','inventory:read','sales:create','register:open','register:close'],
  inventory:['catalog:read','catalog:write','inventory:read','inventory:write','purchasing:read'],
 };
 it('grants shop:manage to owner and manager only',()=>{
  expect(can('owner','shop:manage')).toBe(true);
  expect(can('manager','shop:manage')).toBe(true);
  expect(can('cashier','shop:manage')).toBe(false);
  expect(can('inventory','shop:manage')).toBe(false);
 });
 it('has unique roles and permission definitions',()=>{
  expect(new Set(roles).size).toBe(roles.length);
  expect(new Set(permissions).size).toBe(permissions.length);
 });
 it('enforces every role-permission combination explicitly',()=>{
  for(const role of roles)for(const perm of permissions)
   expect(can(role,perm),role+' '+perm).toBe(policy[role]!.includes(perm));
 });
 it('separates price, purchasing and refund authority',()=>{
  expect(can('cashier','catalog:price')).toBe(false);
  expect(can('inventory','catalog:price')).toBe(false);
  expect(can('cashier','purchasing:read')).toBe(false);
  expect(can('inventory','purchasing:read')).toBe(true);
  expect(can('cashier','sales:refund')).toBe(false);
  expect(can('manager','sales:refund')).toBe(true);
  expect(can('manager','billing:manage')).toBe(false);
 });
});

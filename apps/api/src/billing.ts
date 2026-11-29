import { Hono } from 'hono';
import type { AppEnv } from './types';
import { asData,requirePermission } from './types';
const billing=new Hono<AppEnv>();
// Billing is display/read-only until a verified provider subscription lifecycle exists.
// Never let the browser self-upgrade entitlements.
billing.get('/billing/plan',async c=>{
 const p=requirePermission(c,'billing:manage');
 const row=await c.env.DB.prepare('SELECT plan,max_stores AS maxStores,max_registers AS maxRegisters,max_products AS maxProducts FROM plan_entitlements WHERE organization_id=?').bind(p.organizationId)
 .first<{plan:string;maxStores:number;maxRegisters:number;maxProducts:number}>();
 const values=await c.env.DB.prepare(`SELECT
 (SELECT COUNT(*) FROM stores WHERE organization_id=?) AS stores,
 (SELECT COUNT(*) FROM registers WHERE organization_id=?) AS registers,
 (SELECT COUNT(*) FROM products WHERE organization_id=?) AS products`)
 .bind(p.organizationId,p.organizationId,p.organizationId).first();
 return c.json(asData({plan:row?.plan??'free',limits:{stores:row?.maxStores??1,registers:row?.maxRegisters??1,products:row?.maxProducts??500},usage:values,providerConnected:false}));
});
export default billing;

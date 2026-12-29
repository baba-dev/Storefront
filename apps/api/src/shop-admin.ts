import {Hono} from 'hono';
import {shopSettingsInputSchema,type ShopSettings} from '@storefront/contracts';
import type {AppEnv} from './types';
import {assertShopOrganization,shopBindingEnforced} from './shop-binding';
import {apiId,asData,fail,jsonBody,now,parseBody,requirePermission} from './types';
export const shopAdmin=new Hono<AppEnv>();
type Row={enabled:number;storeId:string;deliveryFeeMinor:number;freeDeliveryOverMinor:number|null;pickupEnabled:number;codEnabled:number;
 upiId:string|null;upiPayee:string|null;heroTitle:string;heroTagline:string;contactText:string;policyText:string;lowStockThreshold:number;updatedAt:number};
const toSettings=(r:Row):ShopSettings=>({enabled:r.enabled===1,storeId:r.storeId,deliveryFeeMinor:r.deliveryFeeMinor,
 freeDeliveryOverMinor:r.freeDeliveryOverMinor,pickupEnabled:r.pickupEnabled===1,codEnabled:r.codEnabled===1,upiId:r.upiId,
 upiPayee:r.upiPayee,heroTitle:r.heroTitle,heroTagline:r.heroTagline,contactText:r.contactText,policyText:r.policyText,lowStockThreshold:r.lowStockThreshold,updatedAt:r.updatedAt});
shopAdmin.get('/shop-settings',async c=>{
 const p=requirePermission(c,'shop:manage');
 const row=await c.env.DB.prepare(`SELECT enabled,store_id AS storeId,delivery_fee_minor AS deliveryFeeMinor,free_delivery_over_minor AS freeDeliveryOverMinor,
  pickup_enabled AS pickupEnabled,cod_enabled AS codEnabled,upi_id AS upiId,upi_payee AS upiPayee,hero_title AS heroTitle,hero_tagline AS heroTagline,contact_text AS contactText,
  policy_text AS policyText,low_stock_threshold AS lowStockThreshold,updated_at AS updatedAt FROM shop_settings WHERE organization_id=?`).bind(p.organizationId).first<Row>();
 if(row)return c.json(asData(toSettings(row)));
 const store=await c.env.DB.prepare('SELECT id FROM stores WHERE organization_id=? ORDER BY created_at,id LIMIT 1').bind(p.organizationId).first<{id:string}>();
 if(!store)fail('NOT_FOUND','No store found.',404);
 const defaults:ShopSettings={enabled:false,storeId:store!.id,deliveryFeeMinor:0,freeDeliveryOverMinor:null,pickupEnabled:true,codEnabled:true,
  upiId:null,upiPayee:null,heroTitle:'',heroTagline:'',contactText:'',policyText:'',lowStockThreshold:3,updatedAt:null};
 return c.json(asData(defaults));
});
shopAdmin.put('/shop-settings',async c=>{
 const p=requirePermission(c,'shop:manage'),b=parseBody(await jsonBody(c),shopSettingsInputSchema);
 await assertShopOrganization(c,p.organizationId);
 const store=await c.env.DB.prepare('SELECT id FROM stores WHERE id=? AND organization_id=?').bind(b.storeId,p.organizationId).first();
 if(!store)fail('VALIDATION_ERROR','Store does not belong to this organization.',422);
 if(b.enabled&&!b.pickupEnabled&&!b.codEnabled&&!b.upiId)
  fail('VALIDATION_ERROR','Enable at least one of pickup, cash on delivery or UPI before turning the shop on.',422);
 const ts=now();
 try{
  await c.env.DB.batch([
   // The bound organization owns the shop: close any other organization's stray open row first (it would trip the single-enabled index).
   // Only enabled flips; the other row's settings and its orders stay as they were. Not done in development, where nothing is bound.
   ...(b.enabled&&shopBindingEnforced(c)?[c.env.DB.prepare('UPDATE shop_settings SET enabled=0,updated_at=? WHERE organization_id<>? AND enabled=1').bind(ts,p.organizationId)]:[]),
   c.env.DB.prepare(`INSERT INTO shop_settings(organization_id,enabled,store_id,delivery_fee_minor,free_delivery_over_minor,pickup_enabled,cod_enabled,
    upi_id,upi_payee,contact_text,policy_text,low_stock_threshold,updated_at,hero_title,hero_tagline) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled,store_id=excluded.store_id,delivery_fee_minor=excluded.delivery_fee_minor,
    free_delivery_over_minor=excluded.free_delivery_over_minor,pickup_enabled=excluded.pickup_enabled,cod_enabled=excluded.cod_enabled,
    upi_id=excluded.upi_id,upi_payee=excluded.upi_payee,contact_text=excluded.contact_text,policy_text=excluded.policy_text,
    low_stock_threshold=excluded.low_stock_threshold,updated_at=excluded.updated_at,
    hero_title=excluded.hero_title,hero_tagline=excluded.hero_tagline`)
    .bind(p.organizationId,b.enabled?1:0,b.storeId,b.deliveryFeeMinor,b.freeDeliveryOverMinor,b.pickupEnabled?1:0,b.codEnabled?1:0,
     b.upiId,b.upiPayee,b.contactText,b.policyText,b.lowStockThreshold,ts,b.heroTitle,b.heroTagline),
   c.env.DB.prepare('INSERT INTO audit_log(id,organization_id,actor_id,action,target_id,detail_json,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(apiId(),p.organizationId,p.userId,'shop.settings_updated',p.organizationId,JSON.stringify({enabled:b.enabled,storeId:b.storeId}),ts)
  ]);
 }catch(error){
  if(/shop_settings\.enabled|shop_settings_single_enabled_idx/i.test(String(error instanceof Error?error.message:error)))
   fail('SHOP_ALREADY_ENABLED','Another shop is already enabled on this deployment.',409);
  throw error;
 }
 return c.json(asData({...b,updatedAt:ts} satisfies ShopSettings));
});

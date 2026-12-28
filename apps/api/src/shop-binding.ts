import type {ApiContext} from './types';
import {fail} from './types';
/**
 * One deployment serves one merchant, so the online shop belongs to exactly one organization: SHOP_ORGANIZATION_ID when set,
 * otherwise the oldest organization (the merchant who set the deployment up). Anyone else who registers later can neither
 * publish a shop nor be served as one. Development does not enforce this: the shared-database worker specs register a fresh
 * organization each and open its shop.
 */
export const shopBindingEnforced=(c:ApiContext):boolean=>c.env.APP_ENV!=='development';
/** The organization the shop is bound to, or null when there is none (no organization yet). Meaningful only while enforced. */
export async function shopOrganizationId(c:ApiContext):Promise<string|null>{
 const configured=c.env.SHOP_ORGANIZATION_ID?.trim();
 if(configured)return configured;
 const row=await c.env.DB.prepare('SELECT id FROM organizations ORDER BY created_at ASC,id ASC LIMIT 1').first<{id:string}>();
 return row?.id??null;
}
/** Refuses a merchant request that would create or change shop state for an organization the shop is not bound to. */
export async function assertShopOrganization(c:ApiContext,organizationId:string):Promise<void>{
 if(!shopBindingEnforced(c))return;
 if(await shopOrganizationId(c)!==organizationId)
  fail('SHOP_NOT_AVAILABLE','The online shop is not available for this organization on this deployment.',403);
}

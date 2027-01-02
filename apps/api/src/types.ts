import type { Context } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { can, type StorefrontRole, type Permission } from '@storefront/domain';
export type Bindings = {
 DB: D1Database; MEDIA?: R2Bucket; APP_ENV: string; RELEASE_SHA?: string; SESSION_PEPPER?: string; WOO_ENCRYPTION_KEY?: string; WOO_EGRESS_GATEWAY_URL?: string; WOO_EGRESS_GATEWAY_SECRET?: string; WOO_EGRESS_TEST_MODE?: string; RESEND_API_KEY?: string; SMTP_HOST?: string; SMTP_PORT?: string; SMTP_USER?: string; SMTP_PASSWORD?: string; EMAIL_FROM?: string; APP_BASE_URL?: string; TURNSTILE_SECRET?: string; SHOP_ORGANIZATION_ID?: string;
};
export type Principal = {
 userId: string; email: string; organizationId: string;
 role: StorefrontRole; sessionId: string; csrfToken: string;
};
export type AppEnv = { Bindings: Bindings; Variables: { principal: Principal } };
export type ApiContext = Context<AppEnv>;
export type ApiMiddleware = MiddlewareHandler<AppEnv>;
export class ApiFailure extends Error {
 constructor(public readonly code:string, message:string, public readonly status:400|401|403|404|409|422|429|500|503 = 400,public readonly details:readonly string[]=[]) {
  super(message); this.name='ApiFailure';
 }
}
export function fail(code:string,message:string,status:400|401|403|404|409|422|429|500|503=400,details:readonly string[]=[]):never {
 throw new ApiFailure(code,message,status,details);
}
export const asData=<T>(data:T)=>({data});
export function principal(c:ApiContext):Principal { return c.get('principal'); }
export function requirePermission(c:ApiContext, permission:Permission):Principal {
 const p=principal(c);
 if(!can(p.role,permission))return fail('FORBIDDEN','You do not have permission to perform this action.',403);
 return p;
}
export function pageLimit(value:string|undefined):number {
 const n=Number(value??'30'); if(!Number.isInteger(n)||n<1) return 30; return Math.min(n,100);
}
export function parseBody<T>(value:unknown,parser:{safeParse:(v:unknown)=>{success:boolean;data?:T;error?:{flatten:()=>unknown}}}):T {
 const result=parser.safeParse(value);
 if(!result.success) return fail('VALIDATION_ERROR','Invalid request payload.',422);
 return result.data as T;
}
export async function jsonBody(c:ApiContext):Promise<unknown> {
 const ct=c.req.header('content-type')??'';
 if (!ct.toLowerCase().startsWith('application/json')) return fail('CONTENT_TYPE','Expected application/json.',400);
 try { return await c.req.json(); } catch { return fail('BAD_JSON','Invalid JSON body.',400); }
}
export function now():number{return Math.floor(Date.now()/1000);}
export function apiId():string{return crypto.randomUUID();}
export function sqlError(error:unknown):never {
 const raw=String(error instanceof Error?error.message:error);
 if(raw.includes('WALLET_CHANGED')||raw.includes('wallet_events.organization_id'))return fail('WALLET_CHANGED','Customer balance changed. Refresh the balance and review the payment.',409);
 if(raw.includes('WALLET_SCOPE'))return fail('NOT_FOUND','Customer or store not found.',404);
 if(raw.includes('RESERVED_CODE'))return fail('RESERVED_CODE','The exact scan code conflicts with a weighted product PLU.',422);
 if(raw.includes('SCAN_CODE_CONFLICT'))return fail('SCAN_CODE_CONFLICT','This barcode or SKU belongs to another variant.',409);
 if(raw.includes('SCAN_ALIAS_LIMIT'))return fail('SCAN_ALIAS_LIMIT','A variant can have at most 20 alternate barcodes.',409);
 if(raw.includes('SCAN_CODE_SCOPE'))return fail('NOT_FOUND','Variant not found.',404);
 if(raw.includes('PLAN_LIMIT')) return fail('PLAN_LIMIT','Your plan limit has been reached.',403);
 if(raw.includes('INSUFFICIENT_STOCK')) return fail('STOCK_CONFLICT','Insufficient stock to complete this operation.',409);
 if(raw.includes('STOCK_TRACKING_IN_USE'))return fail('STOCK_TRACKING_IN_USE','Cannot disable stock tracking while this item has inventory in any store. Reconcile all outstanding units first.',409);
 if(raw.includes('UNTRACKED_STOCK_MOVEMENT'))return fail('UNTRACKED_STOCK_MOVEMENT','This item does not track inventory. Enable stock tracking before receiving, transferring or restocking it.',409);
 if(raw.includes('IMPORT_STOCK_STALE'))return fail('IMPORT_STOCK_STALE','Inventory changed after preview. No import stock update was committed; refresh and review the live stock before retrying.',409);
 if(raw.includes('WAC_COST_STALE'))return fail('WAC_COST_STALE','Inventory valuation changed during this operation. No stock or sale was committed. Review and safely retry using the same original reference.',409);
 if(raw.includes('INVALID_STOCK_TENANT')) return fail('INVALID_STOCK_SCOPE','Stock reference does not belong to this store.',409);
 if(raw.includes('INSUFFICIENT_DRAWER_CASH'))return fail('INSUFFICIENT_DRAWER_CASH','This cash payout exceeds the current recorded drawer balance. Review cash movements or add an authorized float before continuing.',409);
 if(raw.includes('SESSION_CLOSED'))return fail('SESSION_CLOSED','Register has already closed.',409);
 if(raw.includes('REFUND_REGISTER_REQUIRED'))return fail('REFUND_REGISTER_REQUIRED','Cash refunds require an open register in the order store.',409);
 if(raw.includes('REFUND_PAYMENT_CAP'))return fail('REFUND_PAYMENT_CAP','Refund would exceed the original recorded payment.',409);
 if(raw.includes('REFUND_PAYOUT_CAP'))return fail('REFUND_TENDER_CAPACITY','Original tender balance changed. Reconcile the original payout before retrying.',409);
 if(raw.includes('REFUND_PAYOUT_MISMATCH'))return fail('REFUND_QUOTE_CHANGED','Refund allocation changed; no return was committed.',409);
 if(raw.includes('BATCH_UNAVAILABLE')||raw.includes('BATCH_STOCK_MISMATCH')||raw.includes('BATCH_RETURN_EXCEEDED')||raw.includes('TRACKING_MODE_CONFLICT'))return fail('BATCH_UNAVAILABLE','Batch availability or tracking changed; no transaction was committed.',409);
 if(raw.includes('SERIAL_UNAVAILABLE')||raw.includes('SERIAL_STOCK_MISMATCH'))return fail('SERIAL_UNAVAILABLE','Exact-unit availability changed; no transaction was committed.',409);
 if(raw.includes('RETURN_SERIAL_REQUIRED')||raw.includes('SERIAL_REQUIRED'))return fail('SERIAL_REQUIRED','Exact-unit selection is required.',422);
 if(raw.includes('REFUND_STALE'))return fail('REFUND_STALE','Refund quantities changed during processing; review and retry.',409);
 if(raw.includes('REFUND_QUANTITY_EXCEEDED')) return fail('REFUND_QUANTITY_EXCEEDED','Refund quantity exceeds purchased quantity.',409);
 if(raw.includes('REFUND_ORDER_MISMATCH')) return fail('REFUND_ORDER_MISMATCH','Refund line belongs to another order.',409);
 if(raw.includes('OVERRIDE_ALREADY_USED')) return fail('OVERRIDE_ALREADY_USED','Manager override has already been used.',409);
 if(/UNIQUE constraint failed|SQLITE_CONSTRAINT_UNIQUE|constraint failed/i.test(raw)) return fail('CONFLICT','A conflicting record already exists.',409);
 throw error;
}

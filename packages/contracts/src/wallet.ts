import * as z from 'zod';
const positive=z.number().int().positive().max(1000000);
export const loyaltySchema=z.object({
 enabled:z.boolean(),pointsPerMajorUnit:positive,redeemValueMinorPerPoint:positive,minRedeemPoints:positive,
}).strict();
export type WalletRules=z.infer<typeof loyaltySchema>;
export const walletAdjustmentSchema=z.object({
 storeId:z.string().uuid(), idempotencyKey:z.string().uuid(), revision:z.number().int().nonnegative().safe(),
 unit:z.enum(['credit','points']), delta:z.number().int().safe().refine(value=>value!==0),
 reason:z.string().trim().min(3).max(200),pin:z.string().regex(/^\d{4,6}$/),
}).strict();
export type WalletAdjustment=z.infer<typeof walletAdjustmentSchema>;
export type WalletBalance={revision:number;creditMinor:number;points:number};
export type WalletEntry=WalletBalance & {id:string;kind:'adjust'|'sale'|'return';creditDelta:number;pointsDelta:number;reason:string;createdAt:number;shortfallPoints:number};
export type CustomerWallet=WalletBalance & {rules:WalletRules;currency:string;entries:WalletEntry[];next:number|null};
export type CreditLiability={currency:string;outstandingMinor:number;customers:number;points:number;shortfalls:number;exceptions:{orderId:string;refundId:string;orderNumber:string;points:number}[];issuedMinor:number;spentMinor:number};

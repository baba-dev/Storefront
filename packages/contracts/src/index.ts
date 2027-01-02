import * as z from 'zod';

export const idSchema = z.string().uuid();
export const taxModeSchema = z.enum(['exclusive', 'inclusive']);
export const currencySchema = z.string().regex(/^[A-Z]{3}$/);
export const tenderMethodSchema = z.enum(['cash', 'external_card', 'manual_upi', 'store_credit']);

export const productInputSchema = z.object({
  name: z.string().trim().min(1).max(180),
  sku: z.string().trim().max(80).optional(),
  priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  costMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  currency: currencySchema,
  taxable: z.boolean().default(true),
  taxMode: taxModeSchema.default('exclusive'),
  taxRateBps: z.number().int().min(0).max(10000).default(0),
});

export const checkoutLineSchema = z.object({
  variantId: idSchema,
  quantity: z.number().int().positive().max(100000),
  discountMinor: z.number().int().nonnegative().optional(),
  serialItemIds: z.array(idSchema).max(100).optional(),
});

export const tenderLineSchema = z.object({
  method: tenderMethodSchema,
  amountMinor: z.number().int().nonnegative().safe(),
  attestedByCashier: z.boolean().optional(),
  reference: z.string().trim().max(80).optional(),
});

export const checkoutRequestSchema = z.object({
  registerSessionId: idSchema,
  idempotencyKey: idSchema,
  customerId: idSchema.optional(),
  overrideToken: z.string().min(16).max(256).optional(),
  lines: z.array(checkoutLineSchema).min(1).max(200),
  tender: tenderLineSchema.optional(),
  tenders: z.array(tenderLineSchema).min(1).max(5).optional(),
  // A client assertion only. Never used as a price or payment authorization.
  expectedPayableMinor: z.number().int().nonnegative().safe().optional(),
  loyaltyRedeemPoints:z.number().int().positive().safe().optional(),
  provisional:z.boolean().optional(),
  quoteToken: z.string().regex(/^\d{10}\.[a-f0-9]{64}$/).optional(),
}).refine(
  (v) => (v.tender !== undefined) !== (v.tenders !== undefined),
  { message: 'Provide either tender or tenders.' }
);

export const checkoutQuoteRequestSchema=z.object({
  registerSessionId:idSchema,idempotencyKey:idSchema,customerId:idSchema.optional(),
  loyaltyRedeemPoints:z.number().int().positive().safe().optional(),
  tenders:z.array(tenderLineSchema).min(1).max(5).optional(),
  lines:z.array(checkoutLineSchema).min(1).max(200),
});
export type CheckoutQuoteRequest=z.infer<typeof checkoutQuoteRequestSchema>;
export type CheckoutQuote={earnedPoints?:number;redeemedPoints?:number;storeCreditAppliedMinor?:number;quoteToken:string;expiresAt:number;currency:string;cashRoundingMinor:number;subtotalMinor:number;discountMinor:number;taxMinor:number;totalMinor:number;lines:{variantId:string;quantity:number;unitPriceMinor:number;discountMinor:number;taxMinor:number;taxMode:'inclusive'|'exclusive';totalMinor:number}[]};

export type ProductInput = z.infer<typeof productInputSchema>;
export type TenderLineInput = z.infer<typeof tenderLineSchema>;
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

export * from './api';

export * from './receipts';
export * from './scans';
export * from './shop';

export * from './wallet';

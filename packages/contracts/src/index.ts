import { z } from 'zod';

export const idSchema = z.string().uuid();
export const taxModeSchema = z.enum(['exclusive','inclusive']);
export const currencySchema = z.string().regex(/^[A-Z]{3}$/);
export const productInputSchema = z.object({
  name: z.string().trim().min(1).max(180),
  sku: z.string().trim().max(80).optional(),
  priceMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  currency: currencySchema,
  taxable: z.boolean().default(true),
  taxMode: taxModeSchema.default('exclusive'),
  taxRateBps: z.number().int().min(0).max(10000).default(0),
});
export const checkoutLineSchema = z.object({
  variantId: idSchema,
  quantity: z.number().int().positive().max(100000),
  discountMinor: z.number().int().nonnegative().optional(),
});
export const checkoutRequestSchema = z.object({
  registerSessionId: idSchema,
  idempotencyKey: idSchema,
  customerId: idSchema.optional(),
  lines: z.array(checkoutLineSchema).min(1).max(200),
  tender: z.object({
    method: z.enum(['cash','external_card','manual_upi']),
    amountMinor: z.number().int().nonnegative(),
    attestedByCashier: z.boolean().optional(),
  }),
});
export type ProductInput = z.infer<typeof productInputSchema>;
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

export * from './api';

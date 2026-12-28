import * as z from 'zod';

const idSchema = z.string().uuid();
const currencySchema = z.string().regex(/^[A-Z]{3}$/);

const plain = (limit: number) => z.string().trim().max(limit).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/);

export const shopStockStateSchema = z.enum(['in_stock', 'low', 'out']);
export type ShopStockState = z.infer<typeof shopStockStateSchema>;

export const shopVariantSchema = z.object({
  id: idSchema,
  name: z.string(),
  priceMinor: z.number().int().nonnegative().safe(),
  // Lets the cart estimate the tax-inclusive total; the server's total at checkout stays authoritative.
  taxMode: z.enum(['inclusive', 'exclusive']),
  taxRateBps: z.number().int().min(0).max(10000),
  stock: shopStockStateSchema,
  sellable: z.boolean(),
});
export type ShopVariant = z.infer<typeof shopVariantSchema>;

export const shopProductSchema = z.object({
  id: idSchema,
  name: z.string(),
  description: z.string().nullable(),
  categoryId: idSchema.nullable(),
  imageUrl: z.string().nullable(),
  currency: currencySchema,
  fromPriceMinor: z.number().int().nonnegative().safe(),
  // Picked by the merchant for the shop's home page.
  featured: z.boolean().default(false),
  variants: z.array(shopVariantSchema),
});
export type ShopProduct = z.infer<typeof shopProductSchema>;

export const shopCategorySchema = z.object({ id: idSchema, name: z.string() });
export type ShopCategory = z.infer<typeof shopCategorySchema>;

// How many products each filter choice would show, with the shopper's other filters unchanged. A category missing here has none.
const countSchema = z.number().int().nonnegative();
export const shopFacetsSchema = z.object({
  total: countSchema,
  priceMinMinor: countSchema.safe(),
  priceMaxMinor: countSchema.safe(),
  inStock: countSchema,
  featured: countSchema,
  categories: z.array(z.object({ id: idSchema, count: countSchema })),
});
export type ShopFacets = z.infer<typeof shopFacetsSchema>;

export const shopConfigSchema = z.object({
  name: z.string(),
  currency: currencySchema,
  deliveryFeeMinor: z.number().int().nonnegative().safe(),
  freeDeliveryOverMinor: z.number().int().nonnegative().safe().nullable(),
  pickupEnabled: z.boolean(),
  codEnabled: z.boolean(),
  upiEnabled: z.boolean(),
  // Blank means the shop welcomes shoppers with its own name.
  heroTitle: z.string().default(''),
  heroTagline: z.string().default(''),
  contactText: z.string(),
  policyText: z.string(),
});
export type ShopConfig = z.infer<typeof shopConfigSchema>;

export const shopFulfilmentSchema = z.enum(['delivery', 'pickup']);
export const shopPaymentPreferenceSchema = z.enum(['upi', 'cod', 'pickup']);
export type ShopFulfilment = z.infer<typeof shopFulfilmentSchema>;
export type ShopPaymentPreference = z.infer<typeof shopPaymentPreferenceSchema>;

export const shopOrderItemRequestSchema = z.object({
  variantId: idSchema,
  quantity: z.number().int().min(1).max(20),
});

export const shopAddressSchema = z.object({
  line1: plain(120).pipe(z.string().min(1)),
  line2: plain(120).optional(),
  city: plain(80).pipe(z.string().min(1)),
  state: plain(80).optional(),
  pincode: plain(12).pipe(z.string().min(1)),
});
export type ShopAddress = z.infer<typeof shopAddressSchema>;

// Only variantId + quantity are accepted per line: the server owns price, fee, tax and stock.
export const shopOrderRequestSchema = z.object({
  idempotencyKey: idSchema,
  items: z.array(shopOrderItemRequestSchema).min(1).max(30),
  fulfilment: shopFulfilmentSchema,
  paymentPreference: shopPaymentPreferenceSchema,
  customer: z.object({
    name: plain(80).pipe(z.string().min(1)),
    phone: z.string().regex(/^\+?[0-9 ]{7,15}$/),
    email: z.string().trim().max(120).email().optional(),
  }),
  address: shopAddressSchema.optional(),
  // Honeypot: real shoppers leave it empty.
  website: z.string().max(200).optional(),
  // Cloudflare Turnstile response; checked only when the deployment configures TURNSTILE_SECRET.
  turnstileToken: z.string().max(2048).optional(),
}).superRefine((v, ctx) => {
  if (v.fulfilment === 'delivery' && !v.address) {
    ctx.addIssue({ code: 'custom', path: ['address'], message: 'Address is required for delivery.' });
  }
});
export type ShopOrderRequest = z.infer<typeof shopOrderRequestSchema>;

export const shopOrderStatusValueSchema = z.enum(['new', 'confirmed', 'packed', 'shipped', 'ready', 'completed', 'cancelled']);
export const shopPaymentStateSchema = z.enum(['awaiting', 'confirmed']);
export type ShopOrderStatusValue = z.infer<typeof shopOrderStatusValueSchema>;
export type ShopPaymentState = z.infer<typeof shopPaymentStateSchema>;

export const shopOrderPlacedSchema = z.object({
  code: z.string(),
  statusToken: z.string(),
  totalMinor: z.number().int().nonnegative().safe(),
  deliveryFeeMinor: z.number().int().nonnegative().safe(),
  paymentPreference: shopPaymentPreferenceSchema,
  upiUri: z.string().nullable(),
});
export type ShopOrderPlaced = z.infer<typeof shopOrderPlacedSchema>;

export const shopOrderStatusSchema = z.object({
  code: z.string(),
  status: shopOrderStatusValueSchema,
  paymentState: shopPaymentStateSchema,
  fulfilment: shopFulfilmentSchema,
  items: z.array(z.object({
    name: z.string(),
    quantity: z.number().int().positive(),
    lineTotalMinor: z.number().int().nonnegative().safe(),
  })),
  totalMinor: z.number().int().nonnegative().safe(),
  deliveryFeeMinor: z.number().int().nonnegative().safe(),
});
export type ShopOrderStatus = z.infer<typeof shopOrderStatusSchema>;

// Merchant-side shop settings (GET/PUT /shop-settings). `upiEnabled` on the public ShopConfig is derived from `upiId`.
export const shopSettingsInputSchema = z.object({
  enabled: z.boolean(),
  storeId: idSchema,
  deliveryFeeMinor: z.number().int().nonnegative().safe(),
  freeDeliveryOverMinor: z.number().int().nonnegative().safe().nullable(),
  pickupEnabled: z.boolean(),
  codEnabled: z.boolean(),
  upiId: z.string().trim().regex(/^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/).nullable(),
  upiPayee: plain(80).nullable(),
  heroTitle: plain(80).default(''),
  heroTagline: plain(160).default(''),
  contactText: plain(2000),
  policyText: plain(8000),
  lowStockThreshold: z.number().int().min(0).max(1000),
}).strict();
export type ShopSettingsInput = z.infer<typeof shopSettingsInputSchema>;
export type ShopSettings = ShopSettingsInput & { updatedAt: number | null };

// Merchant-side order handling (POST /shop-orders/:id/status and /cancel). Payment is confirmed by a separate action.
export const shopOrderStatusInputSchema = z.object({ status: shopOrderStatusValueSchema }).strict();
export const shopOrderCancelInputSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
// The merchant vouches for the money by hand. Either method fits every preference: a UPI shopper may still pay cash and the reverse.
export const shopOrderConfirmPaymentInputSchema = z.object({
  idempotencyKey: z.string().uuid(),
  method: z.enum(['manual_upi', 'cash']),
  reference: z.string().trim().max(80).optional(),
}).strict();
export type ShopOrderConfirmPaymentInput = z.infer<typeof shopOrderConfirmPaymentInputSchema>;
export type ShopOrderStatusInput = z.infer<typeof shopOrderStatusInputSchema>;
export type ShopOrderCancelInput = z.infer<typeof shopOrderCancelInputSchema>;

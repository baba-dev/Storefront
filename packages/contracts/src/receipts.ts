import * as z from 'zod';

const plain = (limit: number) => z.string().max(limit).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f]*$/);
export const receiptTemplateSchema = z.object({
  version: z.literal(1),
  preset: z.enum(['simple', 'beautiful', 'detailed']),
  accent: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  logoAssetId: z.string().uuid().nullable(),
  show: z.object({
    logo: z.boolean(), storeContact: z.boolean(), taxId: z.boolean(), customer: z.boolean(),
    sku: z.boolean(), productImage: z.boolean(), productDescription: z.boolean(),
    taxBreakdown: z.boolean(), payments: z.boolean(), qr: z.boolean(),
    warranty: z.boolean(), signature: z.boolean(),
  }),
  texts: z.object({ header: plain(240), footer: plain(400), warrantyNotes: plain(600), terms: plain(800) }),
  signature: z.object({ customer: z.boolean(), authorised: z.boolean(), label: plain(60) }),
  defaultPaper: z.enum(['thermal', 'a4']),
});
export type ReceiptTemplate = z.infer<typeof receiptTemplateSchema>;
export type ReceiptSettings = { receiptTemplate?: ReceiptTemplate | null; logoUrl?: string | null };

export const storeContactSchema = z.object({
  phone: plain(30).trim().nullish(),
  email: z.string().trim().max(120).email().or(z.literal('')).nullish(),
  website: plain(120).trim().refine(value => {
    if (!value) return true;
    const url = value.includes('://') ? value : 'https://' + value;
    return !/[\s@]/.test(value) && z.httpUrl().safeParse(url).success;
  }).nullish(),
});

import * as z from 'zod';
import type { Variant } from './api';

export const barcodeSourceSchema = z.enum(['manual','scan_camera','scan_wedge']);
export const barcodeValueSchema = z.string().min(1).max(80).regex(/^[ -~]+$/).refine(code => code === code.trim());
export const barcodePromotionSchema = z.object({barcode:barcodeValueSchema,source:barcodeSourceSchema.default('manual')});
export const scanLookupSchema = z.object({storeId:z.string().uuid(),code:barcodeValueSchema});
export type ScanResult =
  | {kind:'none';variant:null}
  | {kind:'variant';variant:Variant}
  | {kind:'serial';variant:Variant & Required<Pick<Variant,'selectedSerialItem'>>}
  | {kind:'weighted';variant:Variant & {selectedQuantity:number}};
export const barcodeLinkSchema = barcodePromotionSchema.extend({overrideToken:z.string().min(16).max(256)}).strict();

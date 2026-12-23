import { barcodeQuietZones, encodeBarcode, type BarcodeSymbology } from '@storefront/domain';
import type { Product, Variant } from '../../api';
import { classifyCode } from '../../lib/scan/classify';

export const PRESETS = {
  roll50: { name: 'Thermal 50 × 25 mm', width: 50, height: 25, cols: 1, rows: 1, page: '50mm 25mm', margin: 0 },
  roll38: { name: 'Thermal 38 × 25 mm', width: 38, height: 25, cols: 1, rows: 1, page: '38mm 25mm', margin: 0 },
  roll60: { name: 'Thermal 60 × 40 mm', width: 60, height: 40, cols: 1, rows: 1, page: '60mm 40mm', margin: 0 },
  shelf: { name: 'A4 shelf tags · 14 labels · 90 × 35 mm', width: 90, height: 35, cols: 2, rows: 7, page: 'A4 portrait', margin: 8 },
  a4: { name: 'A4 · 24 labels · 60 × 32 mm', width: 60, height: 32, cols: 3, rows: 8, page: 'A4 portrait', margin: 8 },
} as const;
export type PresetId = keyof typeof PRESETS;
export type Preset = (typeof PRESETS)[PresetId];
export type LabelItem = { product: Product; variant: Variant };
export const LABEL_LIMIT = 200;
export const PICKER_PAGE_SIZE = 50;

export function labelProblem(item: LabelItem, format: BarcodeSymbology, widthMm: number): string | null {
  if (!item.variant.barcode) return 'Assign a barcode first.';
  try {
    const encoded = encodeBarcode(item.variant.barcode, format);
    const modules = encoded.modules.length + barcodeQuietZones(encoded.format).reduce((a, b) => a + b, 0);
    // Conservative minimum module size; actual printer/scanner calibration is still required.
    if ((widthMm - 4) / modules < (encoded.format === 'code128' ? 0.25 : 0.33)) return 'Choose a wider label for this code.';
    return null;
  } catch (error) { return error instanceof Error ? error.message : 'Invalid barcode.'; }
}

export function buildQueue(items: LabelItem[], copies: Record<string, number>, limit = LABEL_LIMIT) {
  const chosen = items.filter(({ variant }) => (copies[variant.id] ?? 0) > 0);
  const total = chosen.reduce((sum, { variant }) => sum + (copies[variant.id] ?? 0), 0);
  const overLimit = total > limit;
  const queue = overLimit ? [] : chosen.flatMap((it) => Array.from({ length: copies[it.variant.id] ?? 0 }, () => it));
  return { chosen, total, overLimit, queue };
}

export function paginate(queue: LabelItem[], preset: Preset): LabelItem[][] {
  const size = preset.cols * preset.rows;
  return Array.from({ length: Math.ceil(queue.length / size) }, (_, i) => queue.slice(i * size, (i + 1) * size));
}

export const isLegacyStoreCode = (code: string | null | undefined): boolean => !!code && classifyCode(code).kind === 'legacy-store';

/** Variant ids of the selected products, capped at what the labels page accepts from a handoff. */
export function variantIdsForSelection(products: readonly Pick<Product, 'id' | 'variants'>[], selected: ReadonlySet<string>, max = LABEL_LIMIT): { ids: string[]; truncated: boolean } {
  const all = products.filter((p) => selected.has(p.id)).flatMap((p) => p.variants.map((v) => v.id));
  return { ids: all.slice(0, max), truncated: all.length > max };
}

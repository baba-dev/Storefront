import { scanCodeKey } from '@storefront/domain';
import type { Product, Variant } from '../../api';
import { classifyCode } from '../../lib/scan/classify';
import { weightedPluSet } from './link';

export type CoverageClass = 'missing' | 'alias-only' | 'ok' | 'legacy' | 'problem' | 'duplicate';
export type CoverageRow = { product: Product; variant: Variant; cls: CoverageClass; code: string | null; note?: string };

const EMPTY: Record<CoverageClass, number> = { missing: 0, 'alias-only': 0, ok: 0, legacy: 0, problem: 0, duplicate: 0 };

/**
 * One O(n) pass over the active catalog. A code is a duplicate when its scan key is also the primary code, an alternate
 * code or the SKU of a DIFFERENT variant. Precedence: duplicate > problem > legacy > ok.
 */
export function classifyCoverage(products: readonly Product[]): { rows: CoverageRow[]; counts: Record<CoverageClass, number>; total: number } {
  const active = products.filter((p) => p.active);
  const plus = weightedPluSet(active);
  const owners = new Map<string, Set<string>>(); // code key -> variant ids that use it as a primary, alternate or SKU
  const add = (code: string | null | undefined, id: string) => {
    if (!code) return;
    const key = scanCodeKey(code);
    if (!key) return;
    (owners.get(key) ?? owners.set(key, new Set()).get(key)!).add(id);
  };
  for (const p of active) for (const v of p.variants) { add(v.sku, v.id); add(v.barcode, v.id); for (const a of v.barcodeAliases ?? []) add(a, v.id); }
  const productOf = new Map<string, Product>();
  for (const p of active) for (const v of p.variants) productOf.set(v.id, p);

  const rows: CoverageRow[] = [];
  const counts = { ...EMPTY };
  for (const product of active) for (const variant of product.variants) {
    const code = variant.barcode?.trim() ? variant.barcode : null;
    const aliases = variant.barcodeAliases ?? [];
    let cls: CoverageClass; let note: string | undefined;
    if (!code && aliases.length === 0) cls = 'missing';
    else {
      const clash = [code, ...aliases].flatMap((c) => (c ? [...(owners.get(scanCodeKey(c)) ?? [])] : [])).find((id) => id !== variant.id);
      if (clash) { cls = 'duplicate'; note = `Also used by ${productOf.get(clash)?.name ?? 'another product'}.`; }
      else if (!code) cls = 'alias-only';
      else {
        const info = classifyCode(code, { weightedPlus: plus });
        if (info.kind === 'invalid' || info.kind === 'numeric-bad-check' || info.kind === 'scale-like') { cls = 'problem'; note = `${info.label}: ${info.message}`; }
        else if (info.kind === 'legacy-store') cls = 'legacy';
        else cls = 'ok';
      }
    }
    counts[cls]++;
    rows.push({ product, variant, cls, code, ...(note ? { note } : {}) });
  }
  return { rows, counts, total: rows.length };
}

export const bulkTargets = (rows: readonly CoverageRow[]): string[] => rows.filter((r) => r.cls === 'missing').map((r) => r.variant.id);

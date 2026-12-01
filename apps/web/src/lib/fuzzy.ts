import { expandBarcodeLookupCandidates } from '@storefront/domain';

export type Searchable = { id?: string; name: string; sku?: string; barcode?: string | null };

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** Score how well a query matches text. 0 = no match. Higher is better. */
export function scoreText(query: string, text: string): number {
  const q = norm(query).trim();
  const t = norm(text);
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  const idx = t.indexOf(q);
  if (idx >= 0) return idx === 0 || t[idx - 1] === ' ' ? 70 : 55;
  // every token present (any order)
  const tokens = q.split(/\s+/);
  if (tokens.length > 1 && tokens.every((tok) => t.includes(tok))) return 50;
  // ordered subsequence (typo-tolerant-ish), penalised by gaps
  let ti = 0; let gaps = 0; let last = -1;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return 0;
    if (last >= 0 && found - last > 1) gaps += found - last - 1;
    last = found; ti = found + 1;
  }
  return Math.max(5, 40 - gaps);
}

/** Rank items by name, SKU and barcode. Exact barcode/SKU always wins. */
export function fuzzySearch<T extends Searchable>(items: readonly T[], query: string, limit = 60): T[] {
  const q = query.trim();
  if (!q) return items.slice(0, limit);
  const candidates = expandBarcodeLookupCandidates(q).map(norm);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const exact = (item.barcode && candidates.includes(norm(item.barcode))) || (item.sku && norm(item.sku) === norm(q));
    const score = exact ? 1000 : Math.max(scoreText(q, item.name), item.sku ? scoreText(q, item.sku) * 0.9 : 0, item.barcode ? scoreText(q, item.barcode) * 0.9 : 0);
    if (score > 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name)).slice(0, limit).map((s) => s.item);
}

/** Exact barcode or SKU hit (including UPC-A/EAN-13 leading-zero variants), used by scanners and Enter-to-add. */
export function exactMatch<T extends Searchable>(items: readonly T[], code: string): T | undefined {
  const clean = code.trim();
  if (!clean) return undefined;
  const c = norm(clean);
  const candidates = expandBarcodeLookupCandidates(clean).map(norm);
  return items.find((i) => (i.barcode && candidates.includes(norm(i.barcode))) || (i.sku && norm(i.sku) === c));
}

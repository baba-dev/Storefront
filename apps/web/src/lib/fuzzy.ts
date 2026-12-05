import {scanCodeKey} from '@storefront/domain';
export type Searchable = { id?: string; name: string; sku?: string; barcode?: string | null; barcodeAliases?: readonly string[] };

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
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const exact = [item.barcode,item.sku,...(item.barcodeAliases??[])].some(code=>code&&scanCodeKey(code)===scanCodeKey(q));
    const score = exact ? 1000 : Math.max(scoreText(q, item.name), item.sku ? scoreText(q, item.sku) * 0.9 : 0, item.barcode ? scoreText(q, item.barcode) * 0.9 : 0);
    if (score > 0) scored.push({ item, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name)).slice(0, limit).map((s) => s.item);
}

/** Fail closed on ambiguous legacy cached codes. */
export function exactMatches<T extends Searchable>(items:readonly T[],code:string):T[]{
 const key=scanCodeKey(code.trim());if(!key)return [];
 return items.filter(i=>[i.barcode,i.sku,...(i.barcodeAliases??[])].some(v=>v&&scanCodeKey(v)===key));
}
export function exactMatch<T extends Searchable>(items:readonly T[],code:string):T|undefined{
 const hits=exactMatches(items,code);return hits.length===1?hits[0]:undefined;
}

/** Manual name search only. Never apply fuzzy matches to a scanner event,
 * or choose a name result when the full catalog has a matching scan identity.
 */
export function uniqueNameMatch<T extends Searchable>(items:readonly T[],query:string):T|undefined {
 const q=norm(query).trim();
 if(!q||!/[\p{L}]/u.test(q)||!/^[\p{L}\p{N} ]+$/u.test(q))return undefined;
 const hits=items.filter(item=>norm(item.name).includes(q));
 return hits.length===1?hits[0]:undefined;
}

/** Build once per catalog snapshot. Preserve collisions; duplicate aliases on the same row do not count twice. */
export function buildScanIndex<T extends Searchable>(items: readonly T[]): ReadonlyMap<string, readonly T[]> {
  const index = new Map<string,T[]>();
  for (const item of items) {
    const keys = new Set([item.barcode,item.sku,...(item.barcodeAliases??[])].flatMap(code=>{const key=code?scanCodeKey(code):null;return key?[key]:[];}));
    for (const key of keys) {const hits=index.get(key);if(hits)hits.push(item);else index.set(key,[item]);}
  }
  return index;
}
export function indexedExactMatches<T extends Searchable>(index: ReadonlyMap<string, readonly T[]>, code: string): readonly T[] {
  const key=scanCodeKey(code.trim());return key?index.get(key)??[]:[];
}

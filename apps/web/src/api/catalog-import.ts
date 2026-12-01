import type { CatalogImportProductInput } from '@storefront/contracts';
import { generateInternalEan13, normalizeImportedBarcode } from '@storefront/domain';
import type { BarcodeAssociationItem, ExistingSkuMode, ImportPreview, ImportRequest, ImportWorkflowMode } from './types';

/** RFC4180-style CSV reader for explicit product import. No browser-side financial authority. */
export type CatalogRow = {
  name: string;
  sku: string;
  barcode?: string;
  priceMinor: number;
  costMinor?: number;
  taxRateBps: number;
  initialStock: number;
};

export type ImportFormat = 'woocommerce' | 'storefront' | 'custom';

export type ImportFieldKey =
  | 'name'
  | 'group'
  | 'variant'
  | 'sku'
  | 'barcode'
  | 'category'
  | 'brand'
  | 'price'
  | 'cost'
  | 'unit'
  | 'taxCode'
  | 'taxRate'
  | 'taxMode'
  | 'trackStock'
  | 'initialStock'
  | 'lowStockThreshold'
  | 'description'
  | 'status';

export type ColumnMapping = Record<ImportFieldKey, number>;

export type ParsedImportRowPreview = {
  rowNumber: number;
  name: string;
  variantName: string;
  sku: string;
  barcode?: string;
  barcodeGenerated?: boolean;
  category?: string;
  priceMinor: number;
  costMinor: number;
  initialStock: number;
  warnings: string[];
  error?: string;
};

export type ParsedCatalogResult = {
  mode?: ImportWorkflowMode;
  format: ImportFormat;
  headers: string[];
  mapping: ColumnMapping;
  products: CatalogImportProductInput[];
  associationItems?: BarcodeAssociationItem[];
  rowPreviews: ParsedImportRowPreview[];
  errorCount: number;
  warningCount: number;
};

export const MAX_IMPORT_ROWS = 5000;

function detectCsvDelimiter(text: string): ',' | ';' | '\t' {
  let quoted = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { i += 1; continue; }
      quoted = !quoted;
    } else if (!quoted) {
      if (c === ',') commas += 1;
      else if (c === ';') semis += 1;
      else if (c === '\t') tabs += 1;
      else if (c === '\r' || c === '\n') {
        if (commas > 0 || semis > 0 || tabs > 0) break;
      }
    }
  }
  if (commas === 0 && tabs > 0 && tabs >= semis) return '\t';
  if (commas === 0 && semis > 0) return ';';
  return ',';
}

export function parseCsvCells(source: string): string[][] {
  const result: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const text = source.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(text);
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (!quoted && cell.trim() === '') {
        quoted = true;
      } else if (quoted) {
        quoted = false;
      } else {
        throw new Error('Invalid CSV quoting at character ' + (i + 1));
      }
    } else if (c === delimiter && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((c === '\r' || c === '\n') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((v) => v.trim())) result.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.');
  row.push(cell);
  if (row.some((v) => v.trim())) result.push(row);
  return result;
}

const normHeader = (h: string): string => h.trim().toLowerCase().replace(/[*#:?()]/g, '').replace(/\s+/g, ' ').trim();

const ALIASES: Record<ImportFieldKey, string[]> = {
  name: ['name', 'product', 'product name', 'title', 'item name', 'item'],
  group: ['product group', 'group', 'parent', 'parent sku'],
  variant: ['variant', 'variant name', 'option', 'size', 'color'],
  sku: ['sku', 'item code', 'product code', 'code'],
  barcode: ['barcode', 'ean', 'upc', 'gtin', 'isbn', 'scan code', 'item barcode', 'product barcode', 'meta _barcode', 'gtin, upc, ean, or isbn'],
  category: ['category', 'categories', 'department', 'product category'],
  brand: ['brand', 'brands', 'manufacturer', 'vendor'],
  price: ['price', 'selling price', 'sale price', 'regular price', 'mrp', 'retail price', 'price minor', 'priceminor'],
  cost: ['cost', 'unit cost', 'purchase cost', 'purchase price', 'cost minor', 'costminor', 'cogs'],
  unit: ['unit', 'uom', 'unit of measure'],
  taxCode: ['tax code', 'hsn', 'sac', 'hsn code', 'tax classification'],
  taxRate: ['tax %', 'tax', 'tax rate', 'taxratebps', 'tax bps', 'gst %', 'gst', 'vat %', 'vat'],
  taxMode: ['tax mode', 'taxmode', 'tax type', 'price includes tax'],
  trackStock: ['track stock', 'trackstock', 'manage stock'],
  initialStock: ['opening stock', 'stock', 'initialstock', 'initial stock', 'qty', 'quantity', 'on hand'],
  lowStockThreshold: ['low stock alert', 'low stock', 'low stock threshold', 'reorder level', 'min stock'],
  description: ['description', 'short description', 'notes', 'details'],
  status: ['status', 'active', 'published'],
};

export function suggestColumnMapping(headers: string[]): ColumnMapping {
  const normalized = headers.map(normHeader);
  const used = new Set<number>();
  const mapping = {} as ColumnMapping;
  const keys = Object.keys(ALIASES) as ImportFieldKey[];
  for (const key of keys) {
    let matched = -1;
    for (const alias of ALIASES[key]) {
      const idx = normalized.findIndex((h, i) => !used.has(i) && h === alias);
      if (idx >= 0) {
        matched = idx;
        used.add(idx);
        break;
      }
    }
    mapping[key] = matched;
  }
  return mapping;
}

export function detectImportFormat(headers: string[]): ImportFormat {
  const set = new Set(headers.map(normHeader));
  if (
    set.has('type') &&
    (set.has('regular price') || set.has('in stock') || set.has('attribute 1 name') || set.has('parent'))
  ) {
    return 'woocommerce';
  }
  if (
    (set.has('name') || set.has('product name')) &&
    (set.has('sku') || set.has('item code')) &&
    (set.has('price') || set.has('price minor') || set.has('priceminor'))
  ) {
    return 'storefront';
  }
  return 'custom';
}

function currencyScale(currency: string): { precision: number; factor: number } {
  const precision = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return { precision, factor: 10 ** precision };
}

function parseMoneyCell(raw: string, headerText: string, precision: number, factor: number, label: string): number {
  const clean = raw.trim().replace(/[,\s]/g, '');
  const isMinor = /minor/i.test(headerText);
  if (!/^\d+(?:\.\d+)?$/.test(clean)) throw new Error(`Invalid ${label} "${raw}".`);
  if (!isMinor && (clean.split('.')[1] ?? '').length > precision) {
    throw new Error(`${label} "${raw}" exceeds ${precision}-decimal currency precision.`);
  }
  const minor = isMinor ? Number(clean) : Math.round(Number(clean) * factor);
  if (!Number.isSafeInteger(minor) || minor < 0) throw new Error(`Invalid ${label} "${raw}".`);
  return minor;
}

function parseBoolCell(raw: string, defaultVal: boolean): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return defaultVal;
  if (['1', 'true', 'yes', 'y', 'active', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'n', 'inactive', 'archived', 'off'].includes(s)) return false;
  throw new Error(`Invalid yes/no value "${raw}".`);
}

function parseTaxRateCell(raw: string, headerText: string, defaultBps: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return defaultBps;
  if (/bps/i.test(headerText) && !trimmed.includes('%')) {
    const bps = Number(trimmed);
    if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw new Error(`Invalid tax bps "${raw}".`);
    return bps;
  }
  const num = Number(trimmed.replace(/%$/, '').trim());
  if (!Number.isFinite(num) || num < 0 || num > 100) throw new Error(`Invalid tax percentage "${raw}".`);
  return Math.round(num * 100);
}

function parseTaxModeCell(raw: string, defaultInclusive: boolean): 'exclusive' | 'inclusive' {
  const s = raw.trim().toLowerCase();
  if (!s) return defaultInclusive ? 'inclusive' : 'exclusive';
  if (['inclusive', 'incl', 'yes', 'true', '1'].includes(s)) return 'inclusive';
  if (['exclusive', 'excl', 'no', 'false', '0'].includes(s)) return 'exclusive';
  throw new Error(`Invalid tax mode "${raw}" (use exclusive or inclusive).`);
}

function parseStatusCell(raw: string): 'active' | 'archived' {
  const s = raw.trim().toLowerCase();
  if (!s || ['1', 'true', 'yes', 'active', 'publish', 'published'].includes(s)) return 'active';
  if (['0', 'false', 'no', 'archived', 'draft', 'inactive'].includes(s)) return 'archived';
  throw new Error(`Invalid status "${raw}" (use active or archived).`);
}

function stripHtml(text: string): string {
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function cleanWooCategory(raw: string): string | undefined {
  const first = raw.split(',')[0]?.trim();
  if (!first) return undefined;
  return first.replace(/\s*>\s*/g, ' > ').slice(0, 100);
}

function resolveRowBarcode(
  raw: string,
  seenBarcodes: Set<string>,
  opts: { padNumericToEan13?: boolean; autoGenerate?: boolean },
  warnings: string[],
): { barcode?: string; generated?: boolean } {
  const norm = normalizeImportedBarcode(raw, { padNumericToEan13: opts.padNumericToEan13 });
  if (norm.error) throw new Error(norm.error);
  if (norm.warning) warnings.push(norm.warning);
  if (norm.barcode) {
    if (seenBarcodes.has(norm.barcode)) {
      throw new Error(`Duplicate barcode "${norm.barcode}" in spreadsheet.`);
    }
    seenBarcodes.add(norm.barcode);
    return { barcode: norm.barcode, generated: false };
  }
  if (opts.autoGenerate) {
    const gen = generateInternalEan13(seenBarcodes);
    seenBarcodes.add(gen);
    warnings.push('Generated GS1 EAN-13 barcode.');
    return { barcode: gen, generated: true };
  }
  return {};
}

export function parseWooCommerceMatrix(
  matrix: string[][],
  opts: {
    currency: string;
    defaultTaxRateBps?: number;
    taxInclusive?: boolean;
    autoGenerateMissingBarcodes?: boolean;
    padNumericBarcodesToEan13?: boolean;
  }
): ParsedCatalogResult {
  const [headerRow = [], ...bodyRows] = matrix;
  const headers = headerRow.map((s) => s.trim());
  const norm = headers.map(normHeader);
  const col = (name: string) => norm.indexOf(name);
  const { precision, factor } = currencyScale(opts.currency);
  const defaultTaxBps = opts.defaultTaxRateBps ?? 0;
  const defaultTaxMode: 'exclusive' | 'inclusive' = opts.taxInclusive ? 'inclusive' : 'exclusive';

  const idIdx = col('id');
  const typeIdx = col('type');
  const skuIdx = col('sku');
  const nameIdx = col('name');
  const pubIdx = col('published');
  const shortDescIdx = col('short description');
  const descIdx = col('description');
  const taxStatusIdx = col('tax status');
  const manageStockIdx = col('manage stock');
  const stockIdx = col('stock');
  const lowStockIdx = col('low stock amount');
  const salePriceIdx = col('sale price');
  const regPriceIdx = col('regular price');
  const catIdx = col('categories');
  const parentIdx = col('parent');
  const barcodeIdx = [col('meta _barcode'), col('barcode'), col('gtin'), col('gtin, upc, ean, or isbn')].find((i) => i >= 0) ?? -1;
  const costIdx = [col('meta _wc_cog_cost'), col('cost'), col('purchase price')].find((i) => i >= 0) ?? -1;
  const hsnIdx = [col('meta _hsn_code'), col('tax code'), col('hsn')].find((i) => i >= 0) ?? -1;
  const brandIdx = [col('brands'), col('brand')].find((i) => i >= 0) ?? -1;
  const attrValIndices = [1, 2, 3].map((n) => col(`attribute ${n} values`)).filter((i) => i >= 0);

  const parentsById = new Map<string, CatalogImportProductInput & { _fallbackPriceMinor?: number; _fallbackTaxCode?: string }>();
  const parentsBySkuLower = new Map<string, CatalogImportProductInput & { _fallbackPriceMinor?: number; _fallbackTaxCode?: string }>();
  const orderedProducts: (CatalogImportProductInput & { _fallbackPriceMinor?: number; _fallbackTaxCode?: string })[] = [];
  const rowPreviews: ParsedImportRowPreview[] = [];
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();
  const padEan13 = opts.padNumericBarcodesToEan13 ?? true;
  let errorCount = 0;
  let warningCount = 0;

  const getCell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');

  const resolveWooPrice = (r: string[], fallback?: number): { minor: number; warnings: string[] } => {
    const warnings: string[] = [];
    const saleRaw = getCell(r, salePriceIdx);
    const regRaw = getCell(r, regPriceIdx);
    const regMinor = regRaw ? parseMoneyCell(regRaw, 'regular price', precision, factor, 'regular price') : null;
    const saleMinor = saleRaw ? parseMoneyCell(saleRaw, 'sale price', precision, factor, 'sale price') : null;
    if (saleMinor !== null && (regMinor === null || saleMinor <= regMinor)) {
      return { minor: saleMinor, warnings };
    }
    if (regMinor !== null) return { minor: regMinor, warnings };
    if (fallback !== undefined) return { minor: fallback, warnings };
    warnings.push('No price set; defaulted to 0.');
    return { minor: 0, warnings };
  };

  // Pass 1: create variable parents and standalone simple products
  const pendingVariations: { rowNumber: number; r: string[] }[] = [];
  for (let i = 0; i < bodyRows.length; i += 1) {
    const r = bodyRows[i]!;
    const rowNumber = i + 2;
    const rawType = getCell(r, typeIdx).toLowerCase() || 'simple';
    const types = rawType.split(',').map((t) => t.trim());

    if (types.includes('variation')) {
      pendingVariations.push({ rowNumber, r });
      continue;
    }

    const name = getCell(r, nameIdx);
    const wooId = getCell(r, idIdx);
    const sku = getCell(r, skuIdx);
    if (!name) {
      errorCount += 1;
      rowPreviews.push({ rowNumber, name: '', variantName: '', sku, priceMinor: 0, costMinor: 0, initialStock: 0, warnings: [], error: 'Missing product name.' });
      continue;
    }

    if (types.includes('grouped') || types.includes('external')) {
      warningCount += 1;
      rowPreviews.push({ rowNumber, name, variantName: 'Default', sku, priceMinor: 0, costMinor: 0, initialStock: 0, warnings: [`Skipped unsupported WooCommerce type "${rawType}".`] });
      continue;
    }

    const rawDesc = getCell(r, shortDescIdx) || getCell(r, descIdx);
    const description = rawDesc ? stripHtml(rawDesc).slice(0, 1000) : undefined;
    const brand = getCell(r, brandIdx).slice(0, 120) || undefined;
    const category = cleanWooCategory(getCell(r, catIdx));
    const status = pubIdx >= 0 ? parseStatusCell(getCell(r, pubIdx)) : 'active';

    if (types.includes('variable')) {
      let fallbackPrice: number | undefined;
      try {
        const regRaw = getCell(r, regPriceIdx);
        if (regRaw) fallbackPrice = parseMoneyCell(regRaw, 'regular price', precision, factor, 'regular price');
      } catch { /* child variation prices will decide */ }
      const prod: CatalogImportProductInput & { _fallbackPriceMinor?: number; _fallbackTaxCode?: string } = {
        name: name.slice(0, 180),
        category,
        brand,
        description,
        status,
        variants: [],
        _fallbackPriceMinor: fallbackPrice,
        _fallbackTaxCode: getCell(r, hsnIdx).slice(0, 32) || undefined,
      };
      if (wooId) parentsById.set(wooId, prod);
      if (sku) parentsBySkuLower.set(sku.toLowerCase(), prod);
      orderedProducts.push(prod);
      rowPreviews.push({ rowNumber, name, variantName: 'Variable parent', sku, category, priceMinor: fallbackPrice ?? 0, costMinor: 0, initialStock: 0, warnings: [] });
      continue;
    }

    // Simple product
    try {
      const warnings: string[] = [];
      let effectiveSku = sku;
      if (!effectiveSku) {
        if (wooId) {
          effectiveSku = `WC-${wooId}`;
          warnings.push(`Missing SKU; assigned ${effectiveSku}.`);
        } else {
          throw new Error('SKU is required.');
        }
      }
      const skuKey = effectiveSku.toLowerCase();
      if (seenSkus.has(skuKey)) throw new Error(`Duplicate SKU "${effectiveSku}" in file.`);
      seenSkus.add(skuKey);

      const pRes = resolveWooPrice(r);
      warnings.push(...pRes.warnings);
      const costRaw = getCell(r, costIdx);
      const costMinor = costRaw ? parseMoneyCell(costRaw, 'cost', precision, factor, 'cost') : 0;
      if (costMinor > 0 && pRes.minor < costMinor) warnings.push('Price is below cost.');
      const taxStatus = getCell(r, taxStatusIdx).toLowerCase();
      const taxRateBps = taxStatus === 'none' ? 0 : defaultTaxBps;
      const trackStock = manageStockIdx >= 0 ? parseBoolCell(getCell(r, manageStockIdx), true) : true;
      const stockRaw = getCell(r, stockIdx);
      const initialStock = trackStock && stockRaw ? Math.max(0, Math.floor(Number(stockRaw))) : 0;
      if (stockRaw && !Number.isInteger(Number(stockRaw))) throw new Error(`Invalid stock "${stockRaw}".`);
      const lowRaw = getCell(r, lowStockIdx);
      const lowStockThreshold = lowRaw ? Math.floor(Number(lowRaw)) : undefined;
      if (lowStockThreshold !== undefined && (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0)) {
        throw new Error(`Invalid low stock threshold "${lowRaw}".`);
      }

      const barcodeRes = resolveRowBarcode(
        getCell(r, barcodeIdx),
        seenBarcodes,
        { padNumericToEan13: padEan13, autoGenerate: opts.autoGenerateMissingBarcodes },
        warnings,
      );
      const taxCode = getCell(r, hsnIdx).slice(0, 32) || undefined;
      if (warnings.length) warningCount += 1;

      orderedProducts.push({
        name: name.slice(0, 180),
        category,
        brand,
        description,
        status,
        variants: [{
          variantName: 'Default',
          sku: effectiveSku,
          barcode: barcodeRes.barcode,
          unit: 'pcs',
          taxCode,
          priceMinor: pRes.minor,
          costMinor,
          taxRateBps,
          taxMode: defaultTaxMode,
          trackStock,
          initialStock,
          lowStockThreshold,
        }],
      });
      rowPreviews.push({
        rowNumber,
        name,
        variantName: 'Default',
        sku: effectiveSku,
        barcode: barcodeRes.barcode,
        barcodeGenerated: barcodeRes.generated,
        category,
        priceMinor: pRes.minor,
        costMinor,
        initialStock,
        warnings,
      });
    } catch (e) {
      errorCount += 1;
      rowPreviews.push({ rowNumber, name, variantName: 'Default', sku, priceMinor: 0, costMinor: 0, initialStock: 0, warnings: [], error: e instanceof Error ? e.message : 'Invalid row' });
    }
  }

  // Pass 2: link variations onto parent variable products
  for (const { rowNumber, r } of pendingVariations) {
    const rawParent = getCell(r, parentIdx);
    const parentClean = rawParent.replace(/^id:/i, '').trim();
    const parent = parentsBySkuLower.get(parentClean.toLowerCase()) ?? parentsById.get(parentClean);
    const wooId = getCell(r, idIdx);
    const sku = getCell(r, skuIdx);
    const attrParts = attrValIndices.map((idx) => getCell(r, idx)).filter(Boolean);
    const variantName = (attrParts.join(' / ') || getCell(r, nameIdx) || 'Variant').slice(0, 180);

    try {
      if (!parent) throw new Error(`Parent "${rawParent || '(blank)'}" not found in export.`);
      let effectiveSku = sku;
      const warnings: string[] = [];
      if (!effectiveSku) {
        if (wooId) {
          effectiveSku = `WC-${wooId}`;
          warnings.push(`Missing SKU; assigned ${effectiveSku}.`);
        } else {
          throw new Error('Variation SKU is required.');
        }
      }
      const skuKey = effectiveSku.toLowerCase();
      if (seenSkus.has(skuKey)) throw new Error(`Duplicate SKU "${effectiveSku}" in file.`);
      seenSkus.add(skuKey);

      const pRes = resolveWooPrice(r, parent._fallbackPriceMinor);
      warnings.push(...pRes.warnings);
      const costRaw = getCell(r, costIdx);
      const costMinor = costRaw ? parseMoneyCell(costRaw, 'cost', precision, factor, 'cost') : 0;
      if (costMinor > 0 && pRes.minor < costMinor) warnings.push('Price is below cost.');
      const taxStatus = getCell(r, taxStatusIdx).toLowerCase();
      const taxRateBps = taxStatus === 'none' ? 0 : defaultTaxBps;
      const trackStock = manageStockIdx >= 0 ? parseBoolCell(getCell(r, manageStockIdx), true) : true;
      const stockRaw = getCell(r, stockIdx);
      const initialStock = trackStock && stockRaw ? Math.max(0, Math.floor(Number(stockRaw))) : 0;
      const lowRaw = getCell(r, lowStockIdx);
      const lowStockThreshold = lowRaw ? Math.floor(Number(lowRaw)) : undefined;
      if (lowStockThreshold !== undefined && (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0)) {
        throw new Error(`Invalid low stock threshold "${lowRaw}".`);
      }

      const barcodeRes = resolveRowBarcode(
        getCell(r, barcodeIdx),
        seenBarcodes,
        { padNumericToEan13: padEan13, autoGenerate: opts.autoGenerateMissingBarcodes },
        warnings,
      );

      parent.variants.push({
        variantName,
        sku: effectiveSku,
        barcode: barcodeRes.barcode,
        unit: 'pcs',
        taxCode: getCell(r, hsnIdx).slice(0, 32) || parent._fallbackTaxCode || undefined,
        priceMinor: pRes.minor,
        costMinor,
        taxRateBps,
        taxMode: defaultTaxMode,
        trackStock,
        initialStock,
        lowStockThreshold,
      });
      if (warnings.length) warningCount += 1;
      rowPreviews.push({
        rowNumber,
        name: parent.name,
        variantName,
        sku: effectiveSku,
        barcode: barcodeRes.barcode,
        barcodeGenerated: barcodeRes.generated,
        category: parent.category,
        priceMinor: pRes.minor,
        costMinor,
        initialStock,
        warnings,
      });
    } catch (e) {
      errorCount += 1;
      rowPreviews.push({ rowNumber, name: parent?.name ?? getCell(r, nameIdx), variantName, sku, priceMinor: 0, costMinor: 0, initialStock: 0, warnings: [], error: e instanceof Error ? e.message : 'Invalid variation' });
    }
  }

  const products: CatalogImportProductInput[] = orderedProducts
    .filter((p) => p.variants.length > 0)
    .map(({ _fallbackPriceMinor: _f, _fallbackTaxCode: _t, ...clean }) => clean);

  return {
    mode: 'catalog',
    format: 'woocommerce',
    headers,
    mapping: suggestColumnMapping(headers),
    products,
    rowPreviews: rowPreviews.sort((a, b) => a.rowNumber - b.rowNumber),
    errorCount,
    warningCount,
  };
}

/** Parses a lightweight SKU -> Barcode sheet for associating/generating barcodes without price/stock columns. */
export function parseBarcodeAssociationMatrix(
  matrix: string[][],
  opts: {
    mapping?: ColumnMapping;
    autoGenerateMissingBarcodes?: boolean;
    padNumericBarcodesToEan13?: boolean;
  } = {},
): ParsedCatalogResult {
  if (matrix.length < 2) throw new Error('Spreadsheet needs a header row and at least one SKU row.');
  if (matrix.length - 1 > MAX_IMPORT_ROWS) {
    throw new Error(`Spreadsheets with up to ${MAX_IMPORT_ROWS.toLocaleString()} rows are supported per upload.`);
  }
  const [headerRow = [], ...bodyRows] = matrix;
  const headers = headerRow.map((h) => h.trim());
  const mapping = opts.mapping ?? suggestColumnMapping(headers);
  const autoGen = !!opts.autoGenerateMissingBarcodes;
  const padEan13 = opts.padNumericBarcodesToEan13 ?? true;

  if (mapping.sku < 0 || (!autoGen && mapping.barcode < 0)) {
    return {
      mode: 'barcode_association',
      format: 'custom',
      headers,
      mapping,
      products: [],
      associationItems: [],
      rowPreviews: bodyRows.map((_, i) => ({
        rowNumber: i + 2,
        name: '',
        variantName: '',
        sku: '',
        priceMinor: 0,
        costMinor: 0,
        initialStock: 0,
        warnings: [],
        error: autoGen ? 'Map SKU column before previewing.' : 'Map SKU and Barcode columns (or enable auto-generation).',
      })),
      errorCount: bodyRows.length,
      warningCount: 0,
    };
  }

  const rowPreviews: ParsedImportRowPreview[] = [];
  const items: BarcodeAssociationItem[] = [];
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();
  let errorCount = 0;
  let warningCount = 0;

  const cell = (r: string[], idx: number) => (idx >= 0 ? (r[idx] ?? '').trim() : '');

  for (let i = 0; i < bodyRows.length; i += 1) {
    const r = bodyRows[i]!;
    const rowNumber = i + 2;
    const sku = cell(r, mapping.sku);
    const name = cell(r, mapping.name) || sku;
    const rawBarcode = cell(r, mapping.barcode);
    try {
      if (!sku) throw new Error('SKU is required to match existing variant.');
      const skuKey = sku.toLowerCase();
      if (seenSkus.has(skuKey)) throw new Error(`Duplicate SKU "${sku}" in spreadsheet.`);
      seenSkus.add(skuKey);

      const warnings: string[] = [];
      const bRes = resolveRowBarcode(rawBarcode, seenBarcodes, { padNumericToEan13: padEan13, autoGenerate: autoGen }, warnings);
      if (!bRes.barcode) throw new Error('Barcode is empty (enable auto-generation to assign EAN-13).');
      if (warnings.length) warningCount += 1;

      items.push({ sku, barcode: bRes.barcode });
      rowPreviews.push({
        rowNumber,
        name,
        variantName: 'Default',
        sku,
        barcode: bRes.barcode,
        barcodeGenerated: bRes.generated,
        priceMinor: 0,
        costMinor: 0,
        initialStock: 0,
        warnings,
      });
    } catch (e) {
      errorCount += 1;
      rowPreviews.push({
        rowNumber,
        name,
        variantName: 'Default',
        sku,
        barcode: rawBarcode || undefined,
        priceMinor: 0,
        costMinor: 0,
        initialStock: 0,
        warnings: [],
        error: e instanceof Error ? e.message : 'Invalid barcode row',
      });
    }
  }

  return {
    mode: 'barcode_association',
    format: 'custom',
    headers,
    mapping,
    products: [],
    associationItems: items,
    rowPreviews,
    errorCount,
    warningCount,
  };
}

export function parseSpreadsheetMatrix(
  matrix: string[][],
  opts: {
    currency: string;
    mode?: ImportWorkflowMode;
    defaultTaxRateBps?: number;
    taxInclusive?: boolean;
    mapping?: ColumnMapping;
    forceStandard?: boolean;
    autoGenerateMissingBarcodes?: boolean;
    padNumericBarcodesToEan13?: boolean;
  }
): ParsedCatalogResult {
  if (opts.mode === 'barcode_association') {
    return parseBarcodeAssociationMatrix(matrix, opts);
  }
  if (matrix.length < 2) throw new Error('Spreadsheet needs a header row and at least one product row.');
  if (matrix.length - 1 > MAX_IMPORT_ROWS) {
    throw new Error(`Spreadsheets with up to ${MAX_IMPORT_ROWS.toLocaleString()} rows are supported per upload.`);
  }
  const [headerRow = [], ...bodyRows] = matrix;
  const headers = headerRow.map((h) => h.trim());
  const format = opts.forceStandard ? 'storefront' : detectImportFormat(headers);
  if (format === 'woocommerce' && !opts.mapping) {
    return parseWooCommerceMatrix(matrix, opts);
  }

  const mapping = opts.mapping ?? suggestColumnMapping(headers);
  if (mapping.name < 0 || mapping.sku < 0 || mapping.price < 0) {
    return {
      mode: 'catalog',
      format,
      headers,
      mapping,
      products: [],
      rowPreviews: bodyRows.map((_, i) => ({
        rowNumber: i + 2,
        name: '',
        variantName: '',
        sku: '',
        priceMinor: 0,
        costMinor: 0,
        initialStock: 0,
        warnings: [],
        error: 'Map Name, SKU, and Price columns before previewing.',
      })),
      errorCount: bodyRows.length,
      warningCount: 0,
    };
  }

  const { precision, factor } = currencyScale(opts.currency);
  const defaultTaxBps = opts.defaultTaxRateBps ?? 0;
  const defaultTaxInclusive = !!opts.taxInclusive;
  const padEan13 = opts.padNumericBarcodesToEan13 ?? true;

  const grouped = new Map<string, CatalogImportProductInput>();
  const rowPreviews: ParsedImportRowPreview[] = [];
  const seenSkus = new Set<string>();
  const seenBarcodes = new Set<string>();
  let errorCount = 0;
  let warningCount = 0;

  const cell = (r: string[], key: ImportFieldKey) => {
    const idx = mapping[key];
    return idx >= 0 ? (r[idx] ?? '').trim() : '';
  };

  for (let i = 0; i < bodyRows.length; i += 1) {
    const r = bodyRows[i]!;
    const rowNumber = i + 2;
    const name = cell(r, 'name');
    const sku = cell(r, 'sku');
    const variantRaw = cell(r, 'variant');
    const variantName = variantRaw || 'Default';
    const category = cell(r, 'category').slice(0, 100) || undefined;

    try {
      if (!name || !sku) throw new Error('Name and SKU are required.');
      const skuKey = sku.toLowerCase();
      if (seenSkus.has(skuKey)) throw new Error(`Duplicate SKU "${sku}" in spreadsheet.`);
      seenSkus.add(skuKey);

      const priceMinor = parseMoneyCell(cell(r, 'price'), headers[mapping.price] ?? 'price', precision, factor, 'price');
      const costRaw = cell(r, 'cost');
      const costMinor = costRaw ? parseMoneyCell(costRaw, headers[mapping.cost] ?? 'cost', precision, factor, 'cost') : 0;
      const taxRateBps = mapping.taxRate >= 0 ? parseTaxRateCell(cell(r, 'taxRate'), headers[mapping.taxRate] ?? 'tax', defaultTaxBps) : defaultTaxBps;
      const taxMode = mapping.taxMode >= 0 ? parseTaxModeCell(cell(r, 'taxMode'), defaultTaxInclusive) : (defaultTaxInclusive ? 'inclusive' : 'exclusive');
      const trackStock = mapping.trackStock >= 0 ? parseBoolCell(cell(r, 'trackStock'), true) : true;
      const stockRaw = cell(r, 'initialStock');
      const initialStock = stockRaw ? Number(stockRaw) : 0;
      if (!Number.isInteger(initialStock) || initialStock < 0 || initialStock > 1_000_000) {
        throw new Error(`Invalid opening stock "${stockRaw}".`);
      }
      const lowRaw = cell(r, 'lowStockThreshold');
      const lowStockThreshold = lowRaw ? Number(lowRaw) : undefined;
      if (lowStockThreshold !== undefined && (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0 || lowStockThreshold > 1_000_000)) {
        throw new Error(`Invalid low-stock alert "${lowRaw}".`);
      }
      const status = mapping.status >= 0 ? parseStatusCell(cell(r, 'status')) : 'active';
      const brand = cell(r, 'brand').slice(0, 120) || undefined;
      const description = cell(r, 'description').slice(0, 1000) || undefined;
      const unit = cell(r, 'unit').slice(0, 24) || 'pcs';
      const taxCode = cell(r, 'taxCode').slice(0, 32) || undefined;

      const warnings: string[] = [];
      if (costMinor > 0 && priceMinor < costMinor) warnings.push('Selling price is below cost.');
      const bRes = resolveRowBarcode(
        cell(r, 'barcode'),
        seenBarcodes,
        { padNumericToEan13: padEan13, autoGenerate: opts.autoGenerateMissingBarcodes },
        warnings,
      );
      if (warnings.length) warningCount += 1;

      const groupVal = cell(r, 'group');
      const groupKey = (groupVal || name).toLowerCase();
      let product = grouped.get(groupKey);
      if (!product) {
        product = { name: name.slice(0, 180), category, brand, description, status, variants: [] };
        grouped.set(groupKey, product);
      }
      product.variants.push({
        variantName,
        sku,
        barcode: bRes.barcode,
        unit,
        taxCode,
        priceMinor,
        costMinor,
        taxRateBps,
        taxMode,
        trackStock,
        initialStock,
        lowStockThreshold,
      });

      rowPreviews.push({
        rowNumber,
        name,
        variantName,
        sku,
        barcode: bRes.barcode,
        barcodeGenerated: bRes.generated,
        category,
        priceMinor,
        costMinor,
        initialStock,
        warnings,
      });
    } catch (e) {
      errorCount += 1;
      rowPreviews.push({
        rowNumber,
        name,
        variantName,
        sku,
        category,
        priceMinor: 0,
        costMinor: 0,
        initialStock: 0,
        warnings: [],
        error: e instanceof Error ? e.message : 'Invalid row',
      });
    }
  }

  return {
    format,
    headers,
    mapping,
    products: [...grouped.values()],
    rowPreviews,
    errorCount,
    warningCount,
  };
}

/** Splits grouped product batches to stay within Cloudflare Workers CPU & D1 parameter bounds. */
export function chunkCatalogProducts(
  products: CatalogImportProductInput[],
  maxProducts = 50,
  maxVariants = 150,
): CatalogImportProductInput[][] {
  const chunks: CatalogImportProductInput[][] = [];
  let current: CatalogImportProductInput[] = [];
  let variantCount = 0;

  for (const product of products) {
    const prodVariants = product.variants.length;
    if (current.length > 0 && (current.length >= maxProducts || variantCount + prodVariants > maxVariants)) {
      chunks.push(current);
      current = [];
      variantCount = 0;
    }
    current.push(product);
    variantCount += prodVariants;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Parses string or matrix/request input into structured products using store tax & currency defaults. */
export function parseImportRequest(
  input: string | ImportRequest,
  opts: { currency: string; defaultTaxRateBps?: number; taxInclusive?: boolean },
): ParsedCatalogResult {
  if (typeof input === 'string') {
    const matrix = parseCsvCells(input);
    return parseSpreadsheetMatrix(matrix, opts);
  }
  const matrix = input.matrix ?? parseCsvCells(input.csvText ?? '');
  return parseSpreadsheetMatrix(matrix, {
    ...opts,
    mode: input.mode,
    mapping: input.mapping,
    forceStandard: input.forceStandard,
    autoGenerateMissingBarcodes: input.autoGenerateMissingBarcodes,
    padNumericBarcodesToEan13: input.padNumericBarcodesToEan13,
  });
}

/** Splits barcode association items to <=100 item batches matching Worker endpoint limits. */
export function chunkBarcodeItems(
  items: BarcodeAssociationItem[],
  maxItems = 100,
): BarcodeAssociationItem[][] {
  const chunks: BarcodeAssociationItem[][] = [];
  for (let i = 0; i < items.length; i += maxItems) {
    chunks.push(items.slice(i, i + maxItems));
  }
  return chunks;
}

/** Combines client parse warnings/errors with server dry-run SKU/barcode skips and conflicts. */
export function mergeImportPreview(
  importId: string,
  parsed: ParsedCatalogResult,
  opts: {
    skippedBySku?: Map<string, string>;
    errorsBySku?: Map<string, string>;
    needsStore?: boolean;
    existingSkuMode?: ExistingSkuMode;
  } = {},
): ImportPreview {
  const skippedBySku = opts.skippedBySku ?? new Map<string, string>();
  const errorsBySku = opts.errorsBySku ?? new Map<string, string>();

  const rows: ImportPreview['rows'] = parsed.rowPreviews.map((r) => {
    const skuKey = r.sku.toLowerCase();
    const serverError = skuKey ? errorsBySku.get(skuKey) : undefined;
    const skipReason = skuKey ? skippedBySku.get(skuKey) : undefined;
    const base = {
      row: r.rowNumber,
      name: r.name,
      variantName: r.variantName,
      sku: r.sku,
      barcode: r.barcode,
      barcodeGenerated: r.barcodeGenerated,
      category: r.category,
      priceMinor: r.priceMinor,
      costMinor: r.costMinor,
      initialStock: r.initialStock,
    };
    if (r.error || serverError) {
      return {
        ...base,
        status: 'error',
        messages: [...(r.error ? [r.error] : []), ...(serverError ? [serverError] : []), ...r.warnings],
      };
    }
    if (skipReason) {
      return { ...base, status: 'skipped', messages: [skipReason, ...r.warnings] };
    }
    if (r.warnings.length > 0) {
      return { ...base, status: 'warning', messages: r.warnings };
    }
    return { ...base, status: 'valid', messages: [] };
  });

  const errorCount = rows.filter((r) => r.status === 'error').length;
  const skippedCount = rows.filter((r) => r.status === 'skipped').length;
  const warningCount = rows.filter((r) => r.status === 'warning').length;
  const validCount = rows.filter((r) => r.status === 'valid' || r.status === 'warning').length;

  return {
    importId,
    mode: parsed.mode,
    format: parsed.format,
    headers: parsed.headers,
    mapping: parsed.mapping,
    rows,
    validCount,
    skippedCount,
    warningCount,
    errorCount,
    needsStore: opts.needsStore,
    existingSkuMode: opts.existingSkuMode,
  };
}

/** Backwards-compatible flat CSV parser preserved for existing tests & simple 1-50 row imports. */
export function parseCatalogCsv(csv: string, currency: string): CatalogRow[] {
  const table = parseCsvCells(csv);
  const headers = table.shift()?.map((s) => s.trim().toLowerCase());
  if (!headers) throw new Error('CSV file is empty.');
  const column = (names: string[]) => names.map((n) => headers.indexOf(n)).find((i) => i >= 0) ?? -1;
  const nameCol = column(['name', 'product', 'product name']);
  const skuCol = column(['sku', 'item code']);
  const priceCol = column(['price', 'price minor', 'priceminor']);
  const costCol = column(['cost', 'cost minor', 'costminor', 'unit cost']);
  const barcodeCol = column(['barcode', 'ean', 'upc']);
  const taxCol = column(['tax rate', 'taxratebps', 'tax bps']);
  const stockCol = column(['stock', 'initialstock', 'initial stock']);
  if (nameCol < 0 || skuCol < 0 || priceCol < 0) throw new Error('CSV requires name, SKU and price columns.');
  if (table.length < 1 || table.length > 50) throw new Error('Import 1–50 products per batch.');
  const { precision, factor } = currencyScale(currency);
  const rows = table.map((r, index) => {
    const name = (r[nameCol] ?? '').trim();
    const sku = (r[skuCol] ?? '').trim();
    const raw = (r[priceCol] ?? '').trim();
    const pattern = priceCol >= 0 && /minor/i.test(headers[priceCol] ?? '');
    if (!name || !sku) throw new Error('Row ' + (index + 2) + ': product name and SKU are required.');
    if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new Error('Row ' + (index + 2) + ': invalid price.');
    if (!pattern && (raw.split('.')[1] ?? '').length > precision) throw new Error('Row ' + (index + 2) + ': price exceeds currency precision.');
    const priceMinor = pattern ? Number(raw) : Math.round(Number(raw) * factor);
    let costMinor: number | undefined;
    if (costCol >= 0 && (r[costCol] ?? '').trim() !== '') {
      const rawCost = (r[costCol] ?? '0').trim();
      const costPattern = /minor/i.test(headers[costCol] ?? '');
      if (!/^\d+(?:\.\d+)?$/.test(rawCost)) throw new Error('Row ' + (index + 2) + ': invalid cost.');
      if (!costPattern && (rawCost.split('.')[1] ?? '').length > precision) throw new Error('Row ' + (index + 2) + ': cost exceeds currency precision.');
      costMinor = costPattern ? Number(rawCost) : Math.round(Number(rawCost) * factor);
    }
    const taxValue = taxCol >= 0 ? (r[taxCol] ?? '0').trim() : '0';
    const stockValue = stockCol >= 0 ? (r[stockCol] ?? '0').trim() : '0';
    const taxRateBps = Number(taxValue);
    const initialStock = Number(stockValue);
    if (
      !Number.isSafeInteger(priceMinor) || priceMinor < 0 ||
      (costMinor !== undefined && (!Number.isSafeInteger(costMinor) || costMinor < 0)) ||
      !Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000 ||
      !Number.isInteger(initialStock) || initialStock < 0
    ) {
      throw new Error('Row ' + (index + 2) + ': invalid price, cost, tax basis points or opening stock.');
    }
    const barcode = barcodeCol >= 0 ? (r[barcodeCol] ?? '').trim() : '';
    return { name, sku, priceMinor, ...(costMinor !== undefined ? { costMinor } : {}), taxRateBps, initialStock, ...(barcode ? { barcode } : {}) };
  });
  const seen = new Set<string>();
  for (const r of rows) {
    const key = r.sku.toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate SKU in CSV: ' + r.sku);
    seen.add(key);
  }
  return rows;
}

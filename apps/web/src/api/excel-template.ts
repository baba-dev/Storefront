import type { Sheet, SheetData } from 'write-excel-file/browser';

export type TemplateOptions = {
  currency: string;
  categories: string[];
  defaultTaxRateBps: number;
  taxInclusive: boolean;
};

export const EXCEL_TEMPLATE_HEADERS = [
  'Name *',
  'Variant',
  'SKU *',
  'Barcode',
  'Category',
  'Brand',
  'Price *',
  'Cost',
  'Unit',
  'Tax Code',
  'Tax %',
  'Tax Mode',
  'Track Stock',
  'Opening Stock',
  'Low Stock Alert',
  'Description',
  'Status',
  'Product Group',
] as const;

function samplePrice(minor: number, precision: number): number {
  return Number((minor / 10 ** precision).toFixed(precision));
}

export function buildTemplateSheets(opts: TemplateOptions): Sheet<never>[] {
  const precision = new Intl.NumberFormat('en', { style: 'currency', currency: opts.currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const taxPct = Number(((opts.defaultTaxRateBps ?? 0) / 100).toFixed(2));
  const taxMode = opts.taxInclusive ? 'inclusive' : 'exclusive';
  const catExample = opts.categories[0] ?? 'Beverages';
  const catApparel = opts.categories[1] ?? 'Apparel';

  const headerRow = EXCEL_TEMPLATE_HEADERS.map((h) => ({
    value: h,
    fontWeight: 'bold' as const,
    backgroundColor: '#EEF2FF',
    color: '#1E293B',
  }));

  const pFactor = 10 ** precision;
  const rowsData: SheetData = [
    headerRow,
    [
      { value: 'Arabica House Roast', type: String },
      { value: '250g Bag', type: String },
      { value: 'COF-ARB-250', type: String },
      { value: '8901234567890', type: String },
      { value: catExample, type: String },
      { value: 'Storefront Roasters', type: String },
      { value: samplePrice(450 * pFactor, precision), type: Number },
      { value: samplePrice(240 * pFactor, precision), type: Number },
      { value: 'bag', type: String },
      { value: '0901', type: String },
      { value: taxPct, type: Number },
      { value: taxMode, type: String },
      { value: 'yes', type: String },
      { value: 25, type: Number },
      { value: 5, type: Number },
      { value: 'Whole bean single-origin roast', type: String },
      { value: 'active', type: String },
      { value: 'COFFEE-ARABICA', type: String },
    ],
    [
      { value: 'Cotton Crew Tee', type: String },
      { value: 'Black / Medium', type: String },
      { value: 'TEE-BLK-M', type: String },
      { value: '8901234567891', type: String },
      { value: catApparel, type: String },
      { value: 'Essentials', type: String },
      { value: samplePrice(799 * pFactor, precision), type: Number },
      { value: samplePrice(360 * pFactor, precision), type: Number },
      { value: 'pcs', type: String },
      { value: '6109', type: String },
      { value: taxPct, type: Number },
      { value: taxMode, type: String },
      { value: 'yes', type: String },
      { value: 15, type: Number },
      { value: 4, type: Number },
      { value: 'Combed 100% cotton t-shirt', type: String },
      { value: 'active', type: String },
      { value: 'TEE-COTTON', type: String },
    ],
    [
      { value: 'Cotton Crew Tee', type: String },
      { value: 'Black / Large', type: String },
      { value: 'TEE-BLK-L', type: String },
      { value: '8901234567892', type: String },
      { value: catApparel, type: String },
      { value: 'Essentials', type: String },
      { value: samplePrice(799 * pFactor, precision), type: Number },
      { value: samplePrice(360 * pFactor, precision), type: Number },
      { value: 'pcs', type: String },
      { value: '6109', type: String },
      { value: taxPct, type: Number },
      { value: taxMode, type: String },
      { value: 'yes', type: String },
      { value: 12, type: Number },
      { value: 4, type: Number },
      { value: 'Combed 100% cotton t-shirt', type: String },
      { value: 'active', type: String },
      { value: 'TEE-COTTON', type: String },
    ],
  ];

  const guideData: SheetData = [
    [
      { value: 'Column', fontWeight: 'bold' as const },
      { value: 'Required', fontWeight: 'bold' as const },
      { value: 'Format / Allowed Values', fontWeight: 'bold' as const },
      { value: 'Notes', fontWeight: 'bold' as const },
    ],
    [{ value: 'Name *', type: String }, { value: 'Yes', type: String }, { value: 'Text (1-180 chars)', type: String }, { value: 'Display name; can repeat between separate products. Set the Product Group column to join multiple variants.', type: String }],
    [{ value: 'Variant', type: String }, { value: 'No', type: String }, { value: 'Text (defaults to Default)', type: String }, { value: 'E.g. Medium, 250g, Black / XL.', type: String }],
    [{ value: 'SKU *', type: String }, { value: 'Yes', type: String }, { value: 'Unique SKU code (1-80 chars)', type: String }, { value: 'Must be unique per item variant across your business.', type: String }],
    [{ value: 'Barcode', type: String }, { value: 'No', type: String }, { value: 'EAN-13 / UPC / Code128 text', type: String }, { value: 'Used for hardware barcode scanner lookup at the POS register.', type: String }],
    [{ value: 'Category', type: String }, { value: 'No', type: String }, { value: 'Category name', type: String }, { value: `New categories are created automatically. Existing: ${opts.categories.length ? opts.categories.join(', ') : 'None yet'}`, type: String }],
    [{ value: 'Brand', type: String }, { value: 'No', type: String }, { value: 'Text (up to 120 chars)', type: String }, { value: 'Manufacturer or label name.', type: String }],
    [{ value: 'Price *', type: String }, { value: 'Yes', type: String }, { value: `${opts.currency} (max ${precision} decimals)`, type: String }, { value: 'Selling price per unit in major currency units.', type: String }],
    [{ value: 'Cost', type: String }, { value: 'No', type: String }, { value: `${opts.currency} (max ${precision} decimals)`, type: String }, { value: 'Unit purchase cost used for COGS & Moving Weighted Average Cost valuation.', type: String }],
    [{ value: 'Unit', type: String }, { value: 'No', type: String }, { value: 'pcs, kg, g, box, l, bag...', type: String }, { value: 'Selling unit of measure (defaults to pcs).', type: String }],
    [{ value: 'Tax Code', type: String }, { value: 'No', type: String }, { value: 'HSN / SAC / Tax code', type: String }, { value: 'Optional tax classification code.', type: String }],
    [{ value: 'Tax %', type: String }, { value: 'No', type: String }, { value: '0 to 100 (e.g. 18 or 18%)', type: String }, { value: `Defaults to business default (${taxPct}%).`, type: String }],
    [{ value: 'Tax Mode', type: String }, { value: 'No', type: String }, { value: 'exclusive | inclusive', type: String }, { value: `Defaults to ${taxMode}.`, type: String }],
    [{ value: 'Track Stock', type: String }, { value: 'No', type: String }, { value: 'yes | no', type: String }, { value: 'Set to no for services/digital items.', type: String }],
    [{ value: 'Opening Stock', type: String }, { value: 'No', type: String }, { value: 'Whole integer >= 0', type: String }, { value: 'For new items, creates opening stock at the chosen store. For existing SKUs, preserve leaves on-hand unchanged; set reconciles absolute quantity; add records a physical restock.', type: String }],
    [{ value: 'Low Stock Alert', type: String }, { value: 'No', type: String }, { value: 'Whole integer >= 0', type: String }, { value: 'Reorder notification threshold (defaults to 5).', type: String }],
    [{ value: 'Description', type: String }, { value: 'No', type: String }, { value: 'Text (up to 1000 chars)', type: String }, { value: 'Product notes shown in catalog.', type: String }],
    [{ value: 'Status', type: String }, { value: 'No', type: String }, { value: 'active | archived', type: String }, { value: 'Defaults to active (sellable at register).', type: String }],
    [{ value: 'Product Group', type: String }, { value: 'No', type: String }, { value: 'Stable group key', type: String }, { value: 'Only rows with the same explicit Group key combine into one multi-variant product.', type: String }],
  ];

  return [
    {
      sheet: 'Products',
      stickyRowsCount: 1,
      columns: [
        { width: 26 }, { width: 18 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 18 },
        { width: 11 }, { width: 11 }, { width: 9 }, { width: 11 }, { width: 10 }, { width: 14 },
        { width: 12 }, { width: 14 }, { width: 14 }, { width: 32 }, { width: 10 }, { width: 18 },
      ],
      data: rowsData,
    },
    {
      sheet: 'Guide & Categories',
      stickyRowsCount: 1,
      columns: [{ width: 18 }, { width: 10 }, { width: 30 }, { width: 58 }],
      data: guideData,
    },
  ];
}

export async function downloadProductExcelTemplate(opts: TemplateOptions): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const sheets = buildTemplateSheets(opts);
  await writeXlsxFile(sheets).toFile('storefront-products-template.xlsx');
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'boolean') return val ? 'yes' : 'no';
  return String(val).trim();
}

export async function readExcelSheetsMatrix(file: File): Promise<string[][]> {
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(file);
  const chosen = sheets.find((s) => s.sheet.trim().toLowerCase() === 'products') ?? sheets[0];
  if (!chosen) throw new Error('The Excel workbook contains no sheets.');
  const raw = chosen.data.map((row) => row.map(cellToString));
  return raw.filter((row) => row.some((cell) => cell !== ''));
}

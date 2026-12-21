export type ReceiptPreset = 'simple' | 'beautiful' | 'detailed';
export type ReceiptSections = {
  logo: boolean; storeContact: boolean; taxId: boolean; customer: boolean; sku: boolean; productImage: boolean;
  productDescription: boolean; taxBreakdown: boolean; payments: boolean; qr: boolean; warranty: boolean; signature: boolean;
};
export type ReceiptTemplate = {
  version: 1;
  preset: ReceiptPreset;
  accent: string;
  logoAssetId: string | null;
  show: ReceiptSections;
  texts: { header: string; footer: string; warrantyNotes: string; terms: string };
  signature: { customer: boolean; authorised: boolean; label: string };
  defaultPaper: 'thermal' | 'a4';
};

export const TEXT_LIMITS = { header: 240, footer: 400, warrantyNotes: 600, terms: 800 } as const;
export const PRESETS: ReceiptPreset[] = ['simple', 'beautiful', 'detailed'];
const SECTION_KEYS: (keyof ReceiptSections)[] = ['logo', 'storeContact', 'taxId', 'customer', 'sku', 'productImage', 'productDescription', 'taxBreakdown', 'payments', 'qr', 'warranty', 'signature'];

const base = { version: 1 as const, logoAssetId: null, texts: { header: '', footer: '', warrantyNotes: '', terms: '' }, signature: { customer: false, authorised: false, label: '' } };

export function presetDefaults(preset: ReceiptPreset): ReceiptTemplate {
  const show = (on: Partial<ReceiptSections>): ReceiptSections => ({
    logo: false, storeContact: false, taxId: false, customer: false, sku: false, productImage: false, productDescription: false,
    taxBreakdown: false, payments: false, qr: false, warranty: false, signature: false, ...on,
  });
  if (preset === 'beautiful') {
    return { ...structuredClone(base), preset, accent: '#B4532A', defaultPaper: 'thermal',
      show: show({ logo: true, storeContact: true, taxId: true, customer: true, sku: false, productImage: true, productDescription: true, payments: true, warranty: true }) };
  }
  if (preset === 'detailed') {
    return { ...structuredClone(base), preset, accent: '#1F4E5F', defaultPaper: 'a4',
      signature: { customer: true, authorised: true, label: '' },
      show: show({ logo: true, storeContact: true, taxId: true, customer: true, sku: true, taxBreakdown: true, payments: true, warranty: true, signature: true }) };
  }
  return { ...structuredClone(base), preset: 'simple', accent: '#111111', defaultPaper: 'thermal',
    show: show({ taxId: true, customer: true, sku: true, payments: true }) };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
function channel(v: number): number { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
/** Returns a valid accent that reads on white: invalid → fallback; low contrast → darkened until ≥ 4.5. */
export function clampAccent(hex: string, fallback: string): string {
  if (!HEX.test(hex)) return fallback;
  let n = parseInt(hex.slice(1), 16), out = hex;
  for (let i = 0; i < 40 && contrastRatio(out, '#ffffff') < 4.5; i++) {
    const r = Math.floor(((n >> 16) & 255) * 0.9), g = Math.floor(((n >> 8) & 255) * 0.9), b = Math.floor((n & 255) * 0.9);
    n = (r << 16) | (g << 8) | b;
    out = '#' + n.toString(16).padStart(6, '0');
  }
  return out;
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Never throws. Anything unrecognised resolves to the Simple preset (plus legacy header/footer). */
export function resolveTemplate(raw: unknown, legacy: { header?: string | null; footer?: string | null } = {}): ReceiptTemplate {
  let value: unknown = raw;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { value = null; } }
  const r = obj(value);
  const valid = r.version === 1 && PRESETS.includes(r.preset as ReceiptPreset);
  const preset: ReceiptPreset = valid ? (r.preset as ReceiptPreset) : 'simple';
  const d = presetDefaults(preset);
  const legacyTexts = { header: text(legacy.header, TEXT_LIMITS.header), footer: text(legacy.footer, TEXT_LIMITS.footer) };
  if (!valid) return { ...d, texts: { ...d.texts, ...legacyTexts } };
  const show = { ...d.show };
  const rs = obj(r.show);
  for (const k of SECTION_KEYS) if (typeof rs[k] === 'boolean') show[k] = rs[k] as boolean;
  const rt = obj(r.texts), sig = obj(r.signature);
  return {
    version: 1, preset, show,
    accent: typeof r.accent === 'string' ? clampAccent(r.accent, d.accent) : d.accent,
    logoAssetId: typeof r.logoAssetId === 'string' && r.logoAssetId ? r.logoAssetId : null,
    texts: {
      header: text(rt.header, TEXT_LIMITS.header) || legacyTexts.header,
      footer: text(rt.footer, TEXT_LIMITS.footer) || legacyTexts.footer,
      warrantyNotes: text(rt.warrantyNotes, TEXT_LIMITS.warrantyNotes),
      terms: text(rt.terms, TEXT_LIMITS.terms),
    },
    signature: {
      customer: typeof sig.customer === 'boolean' ? sig.customer : d.signature.customer,
      authorised: typeof sig.authorised === 'boolean' ? sig.authorised : d.signature.authorised,
      label: text(sig.label, 60),
    },
    defaultPaper: r.defaultPaper === 'a4' || r.defaultPaper === 'thermal' ? r.defaultPaper : d.defaultPaper,
  };
}

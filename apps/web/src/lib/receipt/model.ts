import type { OrderLine, Receipt, TenderMethod } from '../../api';
import { tenderLabel } from '../receipt-text';
import type { ReceiptPreset, ReceiptTemplate } from './template';

export type ReceiptViewModel = {
  theme: { preset: ReceiptPreset; accent: string };
  flags: { demo: boolean; provisionalLabel?: string; gift: boolean };
  header: { title: string; logoUrl?: string; storeName: string; address?: string; contact: string[]; taxId?: string };
  meta: { number: string; createdAt: string; customer?: string; customerName?: string; customerTaxId?: string };
  lines: { id: string; name: string; sku?: string; qtyLabel: string; unitPriceMinor: number; discountMinor: number; totalMinor: number; imageUrl?: string; description?: string; warranty?: string; returned?: number }[];
  totals: { label: string; valueMinor: number; kind: 'normal' | 'discount' | 'total' | 'rounding' }[];
  taxBreakdown?: { ratePct: number; taxableMinor: number; taxMinor: number }[];
  payments: { id: string; method: TenderMethod; label: string; amountMinor: number; reference?: string; changeMinor?: number; manual: boolean; refund: boolean }[];
  footer: { text?: string; warrantyNotes?: string; terms?: string; signature?: { customer: boolean; authorised: boolean; label: string }; qrUrl?: string };
};

export type ModelContext = {
  demo?: boolean; provisionalLabel?: string; gift?: boolean; shareUrl?: string;
  labelOf: (l: OrderLine) => { name: string; sku?: string };
};

function qtyLabel(l: OrderLine): string {
  return l.quantityScale && l.quantityScale > 1 ? `${l.quantity / l.quantityScale} ${l.unit ?? ''}`.trim() : String(l.quantity);
}

function breakdown(lines: OrderLine[]): ReceiptViewModel['taxBreakdown'] {
  const taxed = lines.filter((l) => l.taxMinor > 0 || l.taxableMinor !== undefined);
  if (!taxed.length || taxed.some((l) => l.taxableMinor === undefined)) return undefined;
  const byRate = new Map<number, { taxableMinor: number; taxMinor: number }>();
  for (const l of taxed) {
    const rate = l.taxableMinor ? Math.round((l.taxMinor / l.taxableMinor) * 100) : 0;
    const cur = byRate.get(rate) ?? { taxableMinor: 0, taxMinor: 0 };
    cur.taxableMinor += l.taxableMinor!; cur.taxMinor += l.taxMinor;
    byRate.set(rate, cur);
  }
  return [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([ratePct, v]) => ({ ratePct, ...v }));
}

function warrantyText(l: OrderLine): string | undefined {
  const dates = (l.serials ?? []).map((s) => s.warrantyExpiresAt).filter((d): d is string => !!d).map((d) => new Date(d).getTime()).filter(Number.isFinite);
  return dates.length ? `Warranty until ${new Date(Math.min(...dates)).toLocaleDateString()}` : undefined;
}

/** Pure: server receipt data + template → everything a renderer needs. Gift output is whitelisted, not redacted. */
export function buildReceiptModel(receipt: Receipt, template: ReceiptTemplate, ctx: ModelContext): ReceiptViewModel {
  const o = receipt.order, org = receipt.organization, show = template.show, gift = !!ctx.gift;
  const nonEmpty = (s: string): string | undefined => (s.trim() ? s : undefined);
  const header: ReceiptViewModel['header'] = {
    title: template.texts.header || org.name,
    storeName: receipt.store.name,
    ...(receipt.store.address ? { address: receipt.store.address } : {}),
    contact: !gift && show.storeContact ? [receipt.store.phone, receipt.store.email, receipt.store.website].filter((v): v is string => !!v) : [],
    ...(!gift && show.taxId && org.taxId ? { taxId: org.taxId } : {}),
    ...(!gift && show.logo && org.logoUrl ? { logoUrl: org.logoUrl } : {}),
  };
  const lines = o.lines.map((l) => {
    const label = ctx.labelOf(l);
    const base = { id: l.id, name: label.name, qtyLabel: qtyLabel(l), ...(l.returnedQuantity ? { returned: l.returnedQuantity } : {}) };
    if (gift) return { ...base, unitPriceMinor: 0, discountMinor: 0, totalMinor: 0 };
    return {
      ...base, ...(show.sku && label.sku ? { sku: label.sku } : {}),
      unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor, totalMinor: l.totalMinor,
      ...(show.productImage && l.imageUrl ? { imageUrl: l.imageUrl } : {}),
      ...(show.productDescription && l.shortDescription ? { description: l.shortDescription } : {}),
      ...(show.warranty && warrantyText(l) ? { warranty: warrantyText(l)! } : {}),
    };
  });
  const totals: ReceiptViewModel['totals'] = gift ? [] : [
    { label: 'Subtotal', valueMinor: o.subtotalMinor, kind: 'normal' },
    ...(o.discountMinor ? [{ label: 'Discount', valueMinor: o.discountMinor, kind: 'discount' as const }] : []),
    { label: 'Tax', valueMinor: o.taxMinor, kind: 'normal' },
    ...(o.roundingMinor ? [{ label: 'Rounding', valueMinor: o.roundingMinor, kind: 'rounding' as const }] : []),
    { label: 'TOTAL', valueMinor: o.totalMinor, kind: 'total' },
  ];
  const payments: ReceiptViewModel["payments"] = gift || !show.payments ? [] : o.payments.map((p) => ({
    id: p.id, method: p.method, label: `${p.amountMinor < 0 ? 'Refund · ' : ''}${tenderLabel[p.method]}`, amountMinor: p.amountMinor,
    ...(p.reference ? { reference: p.reference } : {}), ...(p.changeMinor ? { changeMinor: p.changeMinor } : {}),
    manual: p.confirmedBy === 'cashier' && p.method !== 'cash' && p.method !== 'store_credit', refund: p.amountMinor < 0,
  }));
  const sig = !gift && show.signature && (template.signature.customer || template.signature.authorised) ? template.signature : undefined;
  const footer: ReceiptViewModel['footer'] = gift ? {} : {
    ...(nonEmpty(template.texts.footer) ? { text: template.texts.footer } : {}),
    ...(show.warranty && nonEmpty(template.texts.warrantyNotes) ? { warrantyNotes: template.texts.warrantyNotes } : {}),
    ...(nonEmpty(template.texts.terms) ? { terms: template.texts.terms } : {}),
    ...(sig ? { signature: { ...sig } } : {}),
    ...(show.qr && ctx.shareUrl ? { qrUrl: ctx.shareUrl } : {}),
  };
  const cust = o.customerName ? `${o.customerName}${o.customerTaxId ? ` (${o.customerTaxId})` : ''}` : undefined;
  return {
    theme: { preset: template.preset, accent: template.accent },
    flags: { demo: !!ctx.demo, ...(ctx.provisionalLabel ? { provisionalLabel: ctx.provisionalLabel } : {}), gift },
    header,
    meta: { number: o.number, createdAt: o.createdAt, ...(show.customer && cust ? { customer: cust, customerName: o.customerName!, ...(o.customerTaxId ? { customerTaxId: o.customerTaxId } : {}) } : {}) },
    lines, totals,
    ...(!gift && show.taxBreakdown && breakdown(o.lines) ? { taxBreakdown: breakdown(o.lines)! } : {}),
    payments, footer,
  };
}

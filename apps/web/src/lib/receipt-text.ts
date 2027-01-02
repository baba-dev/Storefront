import type { Receipt, TenderMethod } from '../api';
import { buildReceiptModel, type ReceiptViewModel } from './receipt/model';
import { resolveTemplate, type ReceiptTemplate } from './receipt/template';

export const tenderLabel: Record<TenderMethod, string> = { store_credit: 'Store credit', cash: 'Cash', external_card: 'Card (external terminal)', manual_upi: 'UPI (manual)' };

/** Resolve the effective template: stored config (if any) + the legacy header/footer columns. */
export function templateFor(r: Receipt, template?: ReceiptTemplate): ReceiptTemplate {
  return template ?? resolveTemplate(r.organization.receiptTemplate, { header: r.organization.receiptHeader, footer: r.organization.receiptFooter });
}

/** Plain-text receipt for sharing/copying. Built only from server receipt data. */
export function receiptText(r: Receipt, fmt: (minor: number) => string, opts: { demo?: boolean; template?: ReceiptTemplate } = {}): string {
  const m = buildReceiptModel(r, templateFor(r, opts.template), { demo: opts.demo, labelOf: (l) => ({ name: l.name, sku: l.sku }) });
  const money = (t: ReceiptViewModel['totals'][number]) => (t.kind === 'discount' ? `-${fmt(t.valueMinor)}` : t.kind === 'rounding' ? `${t.valueMinor > 0 ? '+' : '-'}${fmt(Math.abs(t.valueMinor))}` : fmt(t.valueMinor));
  const lines = [
    ...(m.flags.demo ? ['*** DEMO — NOT A REAL SALE ***'] : []),
    m.header.title,
    m.header.storeName,
    ...(m.header.address ? [m.header.address] : []),
    ...m.header.contact,
    ...(m.header.taxId ? [`Tax ID: ${m.header.taxId}`] : []),
    `Receipt ${m.meta.number}`,
    new Date(m.meta.createdAt).toLocaleString(),
    ...(m.meta.customer ? [`Customer: ${m.meta.customer}`] : []),
    '',
    ...m.lines.flatMap((l) => [
      `${l.qtyLabel} × ${l.name}  ${fmt(l.totalMinor)}`,
      ...(l.description ? [`   ${l.description}`] : []),
      ...(l.warranty ? [`   ${l.warranty}`] : []),
    ]),
    '',
    ...m.totals.map((t) => `${t.label} ${money(t)}`),
    ...(m.taxBreakdown ? ['', ...m.taxBreakdown.map((b) => `Tax ${b.ratePct}% on ${fmt(b.taxableMinor)}: ${fmt(b.taxMinor)}`)] : []),
    ...m.payments.filter((p) => p.amountMinor !== 0).map((p) => `${p.label} ${fmt(p.amountMinor)}${p.reference ? ` [${p.reference}]` : ''}${p.changeMinor ? ` (change ${fmt(p.changeMinor)})` : ''}`),
    ...(m.footer.text ? ['', m.footer.text] : []),
    ...(m.footer.warrantyNotes ? ['', m.footer.warrantyNotes] : []),
    ...(m.footer.terms ? ['', m.footer.terms] : []),
    ...(m.footer.signature ? ['', ...(m.footer.signature.customer ? ['Customer signature: ____________'] : []), ...(m.footer.signature.authorised ? [`${m.footer.signature.label || 'Authorised signatory'}: ____________`] : [])] : []),
    ...(m.footer.qrUrl ? ['', m.footer.qrUrl] : []),
  ];
  return lines.join('\n');
}

/** Gift receipt is explicitly non-fiscal. Whitelist fields rather than redacting a full receipt. */
export function giftReceiptText(r:Receipt,opts:{demo?:boolean}={}):string{
 const o=r.order;
 return [ ...(opts.demo?['*** DEMO — NOT A REAL SALE ***']:[]),r.organization.name,r.store.name,'GIFT RECEIPT — NOT A TAX INVOICE',
  'Original receipt '+o.number,new Date(o.createdAt).toLocaleString(),
  ...o.lines.map(l=>`${l.quantity} × ${l.name}${l.returnedQuantity? ` (${l.returnedQuantity} returned)`:''}`),
  'Present the original receipt reference to the merchant. Returns are subject to store policy.'
 ].join('\n');
}

import type { Receipt, TenderMethod } from '../api';

export const tenderLabel: Record<TenderMethod, string> = { cash: 'Cash', external_card: 'Card (external terminal)', manual_upi: 'UPI (manual)' };

/** Plain-text receipt for sharing/copying. Built only from server receipt data. */
export function receiptText(r: Receipt, fmt: (minor: number) => string, opts: { demo?: boolean } = {}): string {
  const o = r.order;
  const lines = [
    ...(opts.demo ? ['*** DEMO — NOT A REAL SALE ***'] : []),
    r.organization.receiptHeader ?? r.organization.name,
    r.store.name,
    ...(r.store.address ? [r.store.address] : []),
    ...(r.organization.taxId ? [`Tax ID: ${r.organization.taxId}`] : []),
    `Receipt ${o.number}`,
    new Date(o.createdAt).toLocaleString(),
    ...(o.customerName ? [`Customer: ${o.customerName}${o.customerTaxId ? ` (${o.customerTaxId})` : ''}`] : []),
    '',
    ...o.lines.map((l) => `${l.quantity} × ${l.name}  ${fmt(l.totalMinor)}`),
    '',
    `Subtotal ${fmt(o.subtotalMinor)}`,
    ...(o.discountMinor ? [`Discount -${fmt(o.discountMinor)}`] : []),
    `Tax ${fmt(o.taxMinor)}`,
    ...(o.roundingMinor ? [`Rounding ${o.roundingMinor > 0 ? '+' : '-'}${fmt(Math.abs(o.roundingMinor))}`] : []),
    `TOTAL ${fmt(o.totalMinor)}`,
    ...o.payments.filter((p) => p.amountMinor !== 0).map((p) => `${p.amountMinor < 0 ? 'Refund · ' : ''}${tenderLabel[p.method]} ${fmt(p.amountMinor)}${p.reference ? ` [${p.reference}]` : ''}${p.changeMinor ? ` (change ${fmt(p.changeMinor)})` : ''}`),
    ...(r.organization.receiptFooter ? ['', r.organization.receiptFooter] : []),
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

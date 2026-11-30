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
    `Receipt ${o.number}`,
    new Date(o.createdAt).toLocaleString(),
    '',
    ...o.lines.map((l) => `${l.quantity} × ${l.name}  ${fmt(l.totalMinor)}`),
    '',
    `Subtotal ${fmt(o.subtotalMinor)}`,
    ...(o.discountMinor ? [`Discount -${fmt(o.discountMinor)}`] : []),
    `Tax ${fmt(o.taxMinor)}`,
    `TOTAL ${fmt(o.totalMinor)}`,
    ...o.payments.filter((p) => p.amountMinor > 0).map((p) => `${tenderLabel[p.method]} ${fmt(p.amountMinor)}${p.changeMinor ? ` (change ${fmt(p.changeMinor)})` : ''}`),
    ...(r.organization.receiptFooter ? ['', r.organization.receiptFooter] : []),
  ];
  return lines.join('\n');
}

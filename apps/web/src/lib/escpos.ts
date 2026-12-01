import type { Receipt } from '../api';
import { tenderLabel } from './receipt-text';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export type EscPosOptions = {
  widthCols?: 32 | 48;
  openDrawer?: boolean;
  demo?: boolean;
};

/** Normalize Unicode currency symbols and dashes to printable CP437/ASCII for thermal printers. */
function asciiSafe(text: string): string {
  return text
    .replaceAll('\u20b9', 'Rs.')
    .replaceAll('\u20ac', 'EUR ')
    .replaceAll('\u00a3', 'GBP ')
    .replaceAll('\u2212', '-')
    .replaceAll('\u2014', '-')
    .replaceAll('\u2013', '-')
    .replaceAll('\u00d7', 'x')
    .replaceAll('\u00a0', ' ')
    .replace(/[^\x20-\x7e]/g, '?');
}

function encodeAscii(text: string): number[] {
  const safe = asciiSafe(text);
  const out: number[] = [];
  for (let i = 0; i < safe.length; i += 1) out.push(safe.charCodeAt(i) & 0x7f);
  return out;
}

function twoCol(left: string, right: string, cols: number): string {
  const l = asciiSafe(left);
  const r = asciiSafe(right);
  if (l.length + r.length + 1 <= cols) return l + ' '.repeat(cols - l.length - r.length) + r;
  const maxLeft = Math.max(4, cols - r.length - 1);
  return `${l.slice(0, maxLeft)} ${r}`.slice(0, cols);
}

class EscPosBuilder {
  private bytes: number[] = [ESC, 0x40]; // Initialize printer

  align(mode: 'left' | 'center' | 'right') {
    this.bytes.push(ESC, 0x61, mode === 'center' ? 1 : mode === 'right' ? 2 : 0);
    return this;
  }

  bold(on: boolean) {
    this.bytes.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  size(doubleHeight: boolean, doubleWidth = false) {
    this.bytes.push(GS, 0x21, (doubleHeight ? 0x01 : 0) | (doubleWidth ? 0x10 : 0));
    return this;
  }

  line(text = '') {
    this.bytes.push(...encodeAscii(text), LF);
    return this;
  }

  rule(cols: number) {
    return this.line('-'.repeat(cols));
  }

  feed(lines = 3) {
    this.bytes.push(ESC, 0x64, lines);
    return this;
  }

  cut() {
    this.bytes.push(GS, 0x56, 66, 3);
    return this;
  }

  drawerKick() {
    // ESC p m t1 t2 -> pin 2, 50ms on, 500ms off
    this.bytes.push(ESC, 0x70, 0, 25, 250);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

export function buildDrawerKickEscPos(): Uint8Array {
  return new EscPosBuilder().drawerKick().build();
}

export function buildReceiptEscPos(
  receipt: Receipt,
  fmt: (minor: number) => string,
  opts: EscPosOptions = {}
): Uint8Array {
  const cols = opts.widthCols ?? 48;
  const o = receipt.order;
  const b = new EscPosBuilder();

  b.align('center');
  if (opts.demo) {
    b.bold(true).line('*** DEMO - NOT A REAL SALE ***').bold(false);
  }
  b.bold(true).size(true, false).line(receipt.organization.receiptHeader ?? receipt.organization.name).size(false, false).bold(false);
  b.line(receipt.store.name);
  if (receipt.store.address) b.line(receipt.store.address);
  if (receipt.organization.taxId) b.line(`Tax ID: ${receipt.organization.taxId}`);
  b.align('left').rule(cols);

  b.line(twoCol('Receipt', o.number, cols));
  b.line(twoCol('Date', new Date(o.createdAt).toLocaleString(), cols));
  if (o.customerName) b.line(twoCol('Customer', o.customerName, cols));
  if (o.customerTaxId) b.line(twoCol('Cust Tax ID', o.customerTaxId, cols));
  b.rule(cols);

  for (const l of o.lines) {
    const label = l.sku ? `${l.name} (${l.sku})` : l.name;
    b.line(asciiSafe(label).slice(0, cols));
    const left = `${l.quantity} x ${fmt(l.unitPriceMinor)}${l.discountMinor ? ` (-${fmt(l.discountMinor)})` : ''}`;
    b.line(twoCol(left, fmt(l.totalMinor), cols));
  }

  b.rule(cols);
  b.line(twoCol('Subtotal', fmt(o.subtotalMinor), cols));
  if (o.discountMinor) b.line(twoCol('Discount', `-${fmt(o.discountMinor)}`, cols));
  b.line(twoCol('Tax', fmt(o.taxMinor), cols));
  if (o.roundingMinor) {
    const sign = o.roundingMinor > 0 ? '+' : '-';
    b.line(twoCol('Rounding', `${sign}${fmt(Math.abs(o.roundingMinor))}`, cols));
  }
  b.bold(true).size(true, false).line(twoCol('TOTAL', fmt(o.totalMinor), cols)).size(false, false).bold(false);
  b.rule(cols);

  for (const p of o.payments) {
    const prefix = p.amountMinor < 0 ? 'Refund ' : '';
    b.line(twoCol(`${prefix}${tenderLabel[p.method]}`, fmt(p.amountMinor), cols));
    if (p.reference) b.line(`  Ref: ${asciiSafe(p.reference)}`);
    if (p.changeMinor) b.line(twoCol('  Change', fmt(p.changeMinor), cols));
  }

  if (receipt.organization.receiptFooter) {
    b.rule(cols).align('center').line(receipt.organization.receiptFooter);
  }
  b.feed(4).cut();
  if (opts.openDrawer) b.drawerKick();
  return b.build();
}

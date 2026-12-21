import type { Receipt } from '../api';
import { templateFor, tenderLabel } from './receipt-text';
import { buildReceiptModel } from './receipt/model';
import type { ReceiptTemplate } from './receipt/template';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export type EscPosOptions = {
  widthCols?: 32 | 48;
  openDrawer?: boolean;
  demo?: boolean;
  template?: ReceiptTemplate;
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
    this.bytes.push(GS, 0x21, (doubleHeight ? 0x10 : 0) | (doubleWidth ? 0x01 : 0));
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
  const m = buildReceiptModel(receipt, templateFor(receipt, opts.template), { demo: opts.demo, labelOf: (l) => ({ name: l.name, sku: l.sku }) });
  const b = new EscPosBuilder();

  b.align('center');
  if (m.flags.demo) {
    b.bold(true).line('*** DEMO - NOT A REAL SALE ***').bold(false);
  }
  b.bold(true).size(true, false).line(m.header.title).size(false, false).bold(false);
  b.line(m.header.storeName);
  if (m.header.address) b.line(m.header.address);
  for (const c of m.header.contact) b.line(c);
  if (m.header.taxId) b.line(`Tax ID: ${m.header.taxId}`);
  b.align('left').rule(cols);

  b.line(twoCol('Receipt', m.meta.number, cols));
  b.line(twoCol('Date', new Date(m.meta.createdAt).toLocaleString(), cols));
  if (m.meta.customerName) b.line(twoCol('Customer', m.meta.customerName, cols));
  if (m.meta.customerTaxId) b.line(twoCol('Cust Tax ID', m.meta.customerTaxId, cols));
  b.rule(cols);

  for (const l of m.lines) {
    const label = l.sku ? `${l.name} (${l.sku})` : l.name;
    b.line(asciiSafe(label).slice(0, cols));
    if (l.description) b.line(asciiSafe(`  ${l.description}`).slice(0, cols));
    if (l.warranty) b.line(asciiSafe(`  ${l.warranty}`).slice(0, cols));
    const left = `${l.qtyLabel} x ${fmt(l.unitPriceMinor)}${l.discountMinor ? ` (-${fmt(l.discountMinor)})` : ''}`;
    b.line(twoCol(left, fmt(l.totalMinor), cols));
  }

  b.rule(cols);
  for (const t of m.totals) {
    if (t.kind === 'total') b.bold(true).size(true, false).line(twoCol('TOTAL', fmt(t.valueMinor), cols)).size(false, false).bold(false);
    else if (t.kind === 'discount') b.line(twoCol(t.label, `-${fmt(t.valueMinor)}`, cols));
    else if (t.kind === 'rounding') b.line(twoCol(t.label, `${t.valueMinor > 0 ? '+' : '-'}${fmt(Math.abs(t.valueMinor))}`, cols));
    else b.line(twoCol(t.label, fmt(t.valueMinor), cols));
  }
  b.rule(cols);
  for (const x of m.taxBreakdown ?? []) b.line(twoCol(`Tax ${x.ratePct}% on ${fmt(x.taxableMinor)}`, fmt(x.taxMinor), cols));

  for (const p of m.payments) {
    b.line(twoCol(`${p.refund ? 'Refund ' : ''}${tenderLabel[p.method]}`, fmt(p.amountMinor), cols));
    if (p.reference) b.line(`  Ref: ${asciiSafe(p.reference)}`);
    if (p.changeMinor) b.line(twoCol('  Change', fmt(p.changeMinor), cols));
  }

  const f = m.footer;
  if (f.text) b.rule(cols).align('center').line(f.text);
  if (f.warrantyNotes) b.align('left').rule(cols).line(f.warrantyNotes);
  if (f.terms) b.align('left').rule(cols).line(f.terms);
  if (f.signature) {
    b.align('left').feed(2);
    if (f.signature.customer) b.line('Customer signature').line('.'.repeat(Math.min(cols, 32))).feed(1);
    if (f.signature.authorised) b.line(f.signature.label || 'Authorised signatory').line('.'.repeat(Math.min(cols, 32)));
  }
  b.feed(4).cut();
  if (opts.openDrawer) b.drawerKick();
  return b.build();
}


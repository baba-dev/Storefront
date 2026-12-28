import { CounterArt } from '../../components/PageHead';
import { useState } from 'react';
import { Minus, Percent, Pause, Plus, Trash2, UserRound, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Banner, Button, Combobox, Dialog, Field, IconButton, Input, NumericKeypad, Select } from '@storefront/ui';
import { cartItemCount, displayQuantity,estimateTotals,lineGrossMinor,useCart, type CartLine } from '../../state/cart';
import { useMoney } from '../../components/useMoney';
import { parseMajor } from '../../lib/money';
import { useSession } from '../../state/session';
import { describeError } from '../../lib/errors';
import { knownQuantityLimit, quantityAllowed } from './quantity';
import { shortcutKeys, usePrefs } from '../../state/prefs';

function QuantityDialog({ line, limit, onClose }: { line: CartLine | null; limit?: number; onClose: () => void }) {
  const setQty = useCart((s) => s.setQty);
  const [digits, setDigits] = useState('');
  if (!line) return null;
  const scale=line.quantityScale??1,step=line.quantityStep??1;
  const shown=digits?Number(digits):line.quantity/scale;
  const n=Math.round(shown*scale/step)*step;
  return (
    <Dialog open onClose={onClose} title={`Quantity — ${line.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!digits || n < step || !quantityAllowed(line.quantity,n,limit)} onClick={() => { setQty(line.variantId, n); onClose(); }}>Set to {line.measurementMode==='weighted'?`${n/scale} ${line.unit}`:n}</Button></>}>
      <div className="stack"><div className="pay-amount"><strong data-testid="qty-display">{line.measurementMode==='weighted'?`${shown||0} ${line.unit}`:n}</strong></div>{limit!==undefined?<small role="status">{limit/scale} {line.unit??'pcs'} available at this store</small>:null}{line.measurementMode==='weighted'?<Field label={`Quantity (${line.unit})`}><Input inputMode="decimal" value={digits} onChange={e=>setDigits(e.target.value)} data-autofocus/></Field>:<NumericKeypad value={digits} onChange={setDigits} maxLength={5} />}</div>
    </Dialog>
  );
}

function LineDiscount({ line }: { line: CartLine }) {
  const set = useCart((s) => s.setLineDiscount);
  const { currency, locale, fmt } = useMoney();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'amount' | 'percent'>('amount');
  const [val, setVal] = useState('');
  const gross = lineGrossMinor(line);
  const minor = kind === 'percent' ? (Number(val) >= 0 && Number(val) <= 100 && val ? Math.round(gross * Number(val) / 100) : null) : parseMajor(val || '0', currency, locale);
  const formId = `line-discount-${line.variantId}`;
  const apply = () => { if (minor !== null && minor <= gross) { set(line.variantId, minor); setOpen(false); } };
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => { setVal(''); setKind('amount'); setOpen(true); }}><Percent size={14} aria-hidden />{line.discountMinor ? `−${fmt(line.discountMinor)}` : 'Discount'}<span className="sf-sr-only"> for {line.name}</span></Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Discount — ${line.name}`}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>{line.discountMinor ? <Button variant="ghost" onClick={() => { set(line.variantId, 0); setOpen(false); }}>Remove</Button> : null}<Button type="submit" form={formId} disabled={minor === null || minor > gross}>Apply</Button></>}>
        <form id={formId} className="stack" onSubmit={(e) => { e.preventDefault(); apply(); }}>
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value as 'amount' | 'percent')}><option value="amount">Amount ({currency})</option><option value="percent">Percent (%)</option></Select></Field>
          <Field label="Value" error={val && minor === null ? 'Enter a valid number' : minor !== null && minor > gross ? 'More than the line total' : undefined}><Input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} data-autofocus /></Field>
          <small>The server validates discounts and may require manager approval.</small>
        </form>
      </Dialog>
    </>
  );
}

function OrderDiscount() {
  const d = useCart((s) => s.orderDiscount);
  const setD = useCart((s) => s.setOrderDiscount);
  const { currency, locale } = useMoney();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'amount' | 'percent'>('percent');
  const [val, setVal] = useState('');
  const minor = kind === 'amount' ? parseMajor(val || '0', currency, locale) : null;
  const pct = Number(val);
  const valid = kind === 'percent' ? val !== '' && pct > 0 && pct <= 100 : minor !== null && minor > 0;
  const apply = () => { if (!valid) return; setD(kind === 'percent' ? { kind: 'percent', value: pct } : { kind: 'amount', valueMinor: minor! }); setOpen(false); };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => { setVal(''); setOpen(true); }}><Percent size={14} aria-hidden />{d ? 'Edit discount' : 'Order discount'}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Order discount"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>{d ? <Button variant="ghost" onClick={() => { setD(null); setOpen(false); }}>Remove</Button> : null}<Button type="submit" form="order-discount-form" disabled={!valid}>Apply</Button></>}>
        <form id="order-discount-form" className="stack" onSubmit={(e) => { e.preventDefault(); apply(); }}>
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value as 'amount' | 'percent')}><option value="percent">Percent (%)</option><option value="amount">Amount ({currency})</option></Select></Field>
          <Field label="Value"><Input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} data-autofocus /></Field>
          <small>Spread across items; the server checks it before accepting payment.</small>
        </form>
      </Dialog>
    </>
  );
}

function CustomerPicker() {
  const { api } = useSession();
  const customer = useCart((s) => s.customer);
  const setCustomer = useCart((s) => s.setCustomer);
  const q = useQuery({ queryKey: ['customers', ''], queryFn: () => api.listCustomers(), staleTime: 60_000, retry: false });
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(''); const [phone, setPhone] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setPicking(true)}><UserRound size={14} aria-hidden />{customer ? customer.name : 'Add customer'}</Button>
      <Dialog open={picking} onClose={() => setPicking(false)} title="Customer"
        footer={<><Button variant="secondary" onClick={() => setPicking(false)}>Close</Button>{customer ? <Button variant="ghost" onClick={() => { setCustomer(null); setPicking(false); }}>Remove</Button> : null}<Button onClick={() => { setPicking(false); setAdding(true); }}>New customer</Button></>}>
        <div className="stack">
          {q.isError ? <small className="sf-error-text">Customers are unavailable right now.</small> : null}
          <Combobox label="Find customer" placeholder="Search customers" value={customer?.id ?? null} onChange={(id) => { const c = q.data?.find((x) => x.id === id); if (c) { setCustomer({ id: c.id, name: c.name }); setPicking(false); } }}
            options={(q.data ?? []).map((c) => ({ value: c.id, label: c.name, hint: c.phone ?? c.email ?? undefined }))} />
        </div>
      </Dialog>
      <Dialog open={adding} onClose={() => setAdding(false)} title="New customer" footer={<><Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
        <Button disabled={!name.trim()} onClick={async () => { try { const c = await api.createCustomer({ name: name.trim(), phone: phone.trim() || undefined }); setCustomer({ id: c.id, name: c.name }); void q.refetch(); setAdding(false); setName(''); setPhone(''); setErr(null); } catch (e) { setErr(describeError(e).message); } }}>Save & assign</Button></>}>
        <div className="stack">{err ? <Banner tone="danger">{err}</Banner> : null}<Field label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus /></Field><Field label="Phone"><Input inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field></div>
      </Dialog>
    </>
  );
}

export function CartPanel({ open, onCloseSheet, onPay, onHold, onClear, stock, backorderIds, canPay, payBlockedReason }: {
  open: boolean; onCloseSheet: () => void; onPay: () => void; onHold: () => void; onClear: () => void;
  stock: Map<string, number> | undefined; backorderIds?: ReadonlySet<string>; canPay: boolean; payBlockedReason?: string;
}) {
  const cart = useCart();
  const { fmt } = useMoney();
  const keys=shortcutKeys(usePrefs(s=>s.registerShortcuts));
  const [qtyLine, setQtyLine] = useState<CartLine | null>(null);
  const limitFor = (line: CartLine) => knownQuantityLimit(line.trackStock, backorderIds?.has(line.variantId) ?? false, stock?.get(line.variantId));
  const totals = estimateTotals(cart);
  const count = cartItemCount(cart.lines);
  return (
    <aside className="cart" data-open={open} aria-label="Cart">
      <div className="cart-head">
        <div><h2>Current sale</h2><small data-testid="cart-count">{count} item{count === 1 ? '' : 's'}</small></div>
        <div className="row" style={{ gap: 4 }}>
          <IconButton label={keys ? `Hold sale (${keys.hold})` : "Hold sale"} onClick={onHold} disabled={cart.lines.length === 0}><Pause size={20} /></IconButton>
          <IconButton label="Clear cart" onClick={onClear} disabled={cart.lines.length === 0}><Trash2 size={20} /></IconButton>
          <IconButton label="Close cart" className="cart-close" onClick={onCloseSheet} style={{ display: open ? undefined : 'none' }}><X size={20} /></IconButton>
        </div>
      </div>
      {cart.lines.length === 0 ? (
        <div className="sf-empty" style={{ flex: 1 }}><CounterArt item="basket" /><h3>Cart is empty</h3><p>Scan a barcode or tap a product to start a sale.</p></div>
      ) : (
        <ul className="cart-lines" aria-label="Cart items">
          {cart.lines.map((l) => {
            const avail = limitFor(l);
            const over = avail !== undefined && l.quantity > avail;
            return (
              <li key={l.variantId} className="cart-line" data-testid="cart-line">
                <div className="cart-line-top">
                  <div><div className="cart-line-name">{l.name}</div><small>{l.sku} · {fmt(l.unitPriceMinor)} per {l.measurementMode==='weighted'?l.unit:'item'}</small>{l.serialNumbers?.length?<small className="cell-sub">{l.serialNumbers.map(s=>`Serial ${s}`).join(' · ')}</small>:null}</div>
                  <strong className="mono">{fmt(lineGrossMinor(l) - l.discountMinor)}</strong>
                </div>
                <div className="row-between">
                  <div className="qty" role="group" aria-label={`Quantity for ${l.name}`}>
                    <button type="button" aria-label={`Decrease quantity of ${l.name}`} onClick={() => cart.setQty(l.variantId, l.quantity - (l.quantityStep??1))}><Minus size={18} aria-hidden /></button>
                    <button type="button" className="qty-value" aria-label={`Quantity ${displayQuantity(l)}. Edit`} disabled={l.trackingMode==='serial'} onClick={() => setQtyLine(l)}>{displayQuantity(l)}</button>
                    <button type="button" aria-label={`Increase quantity of ${l.name}`} disabled={l.trackingMode==='serial'||!quantityAllowed(l.quantity,l.quantity+(l.quantityStep??1),avail)} title={l.trackingMode==='serial'?'Scan another serial or IMEI':''} onClick={() => cart.setQty(l.variantId, l.quantity + (l.quantityStep??1))}><Plus size={18} aria-hidden /></button>
                  </div>
                  <div className="row" style={{ gap: 2 }}><LineDiscount line={l} /><IconButton compact label={`Remove ${l.name}`} onClick={() => cart.remove(l.variantId)}><Trash2 size={17} /></IconButton></div>
                </div>
                {over ? <span className="sf-error-text" role="status">Only {avail} in stock at this store.</span> : null}
              </li>
            );
          })}
        </ul>
      )}
      <div className="cart-foot">
        <div className="row"><CustomerPicker /><OrderDiscount /></div>
        <div className="totals" aria-live="polite">
          <div><span>Subtotal</span><span>{fmt(totals.subtotalMinor)}</span></div>
          {totals.discountMinor ? <div><span>Discount</span><span>−{fmt(totals.discountMinor)}</span></div> : null}
          <div><span>Tax (estimate)</span><span>{fmt(totals.taxMinor)}</span></div>
          <div className="grand"><span>Total</span><span data-testid="cart-total">{fmt(totals.totalMinor)}</span></div>
        </div>
        <Button size="lg" block disabled={cart.lines.length === 0 || !canPay} onClick={onPay} data-testid="pay">Pay {fmt(totals.totalMinor)}</Button>
        {payBlockedReason ? <small role="status">{payBlockedReason}</small> : null}
        <small>Final prices, tax and stock are confirmed by the server at payment.</small>
      </div>
      <QuantityDialog key={qtyLine?.variantId??'closed'} line={qtyLine ? cart.lines.find(l=>l.variantId===qtyLine.variantId)??null : null} limit={qtyLine?limitFor(qtyLine):undefined} onClose={() => setQtyLine(null)} />
    </aside>
  );
}

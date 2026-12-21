import { useState, type CSSProperties } from 'react';
import '@fontsource-variable/plus-jakarta-sans/index.css';
import './receipt.css';
import type { ReceiptViewModel } from './model';

const wrap: CSSProperties = { overflowWrap: 'anywhere' };

/** Decorative image: a failed or blocked load simply disappears (receipts must print offline). */
function SafeImage({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className={className} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export type ReceiptDocumentProps = { model: ReceiptViewModel; paper: 'thermal' | 'a4'; fmt: (minor: number) => string; printCopy?: boolean };

/** Renders a ReceiptViewModel. All merchant text is a React text node (never HTML). */
export function ReceiptDocument({ model: m, paper, fmt, printCopy }: ReceiptDocumentProps) {
  const gift = m.flags.gift;
  const style = { '--r-accent': m.theme.accent } as CSSProperties;
  return (
    <div className="receipt" data-paper={paper} data-preset={m.theme.preset} data-testid={printCopy ? undefined : 'receipt'} style={style}>
      {m.flags.demo ? <div className="r-flag">DEMO — NOT A REAL SALE</div> : null}
      {m.flags.provisionalLabel ? <div className="r-flag">{m.flags.provisionalLabel}</div> : null}
      {m.header.logoUrl ? <SafeImage src={m.header.logoUrl} className="r-logo" /> : null}
      <h3 style={wrap}>{m.header.title}</h3>
      <div className="r-center" style={wrap}>{m.header.storeName}</div>
      {m.header.address ? <div className="r-center" style={wrap}>{m.header.address}</div> : null}
      {m.header.contact.map((c) => <div key={c} className="r-center" style={wrap}>{c}</div>)}
      {m.header.taxId ? <div className="r-center">Tax ID: {m.header.taxId}</div> : null}
      <hr />
      <div className="r-row"><span>Receipt</span><strong>{m.meta.number}</strong></div>
      <div className="r-row"><span>Date</span><span>{new Date(m.meta.createdAt).toLocaleString()}</span></div>
      {m.meta.customer ? <div className="r-row"><span>Customer</span><span style={wrap}>{m.meta.customer}</span></div> : null}
      <hr />
      {m.lines.map((l) => (
        <div key={l.id} className={l.imageUrl ? 'r-line r-line-media' : 'r-line'} style={{ marginBottom: 4 }}>
          {l.imageUrl ? <SafeImage src={l.imageUrl} className="r-thumb" /> : null}
          <div className="r-line-body">
            <div style={wrap}>{l.name}{l.sku ? ` (${l.sku})` : ''}</div>
            {l.description ? <div className="r-desc" style={wrap}>{l.description}</div> : null}
            {l.warranty ? <div className="r-desc">{l.warranty}</div> : null}
            {gift
              ? <div className="r-row"><span>{l.qtyLabel}{l.returned ? ` (${l.returned} returned)` : ''}</span></div>
              : <div className="r-row"><span>{l.qtyLabel} × {fmt(l.unitPriceMinor)}{l.discountMinor ? ` (−${fmt(l.discountMinor)})` : ''}</span><span>{fmt(l.totalMinor)}</span></div>}
          </div>
        </div>
      ))}
      {gift ? null : (
        <>
          <hr />
          {m.totals.map((t) => (
            <div key={t.label} className="r-row" style={t.kind === 'total' ? { fontSize: '1.2em', fontWeight: 800 } : undefined}>
              <span>{t.label}</span>
              <span>{t.kind === 'discount' ? '−' : t.kind === 'rounding' ? (t.valueMinor > 0 ? '+' : '−') : ''}{fmt(t.kind === 'rounding' ? Math.abs(t.valueMinor) : t.valueMinor)}</span>
            </div>
          ))}
          <hr />
          {m.payments.map((p) => (
            <div key={p.id}>
              <div className="r-row"><span>{p.label}</span><span>{fmt(p.amountMinor)}</span></div>
              {p.reference ? <div className="muted" style={{ fontSize: '.85em' }}>Ref: {p.reference}</div> : null}
              {p.changeMinor ? <div className="r-row"><span>Change</span><span>{fmt(p.changeMinor)}</span></div> : null}
              {p.manual ? <div className="muted" style={{ fontSize: '.85em' }}>Confirmed manually by cashier</div> : null}
            </div>
          ))}
          {m.footer.text ? <><hr /><div className="r-center" style={wrap}>{m.footer.text}</div></> : null}
        </>
      )}
    </div>
  );
}

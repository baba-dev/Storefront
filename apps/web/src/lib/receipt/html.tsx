import { useState, type CSSProperties } from 'react';
import '@fontsource-variable/plus-jakarta-sans/index.css';
import './receipt.css';
import type { ReceiptViewModel } from './model';
import { qrModules, qrPath } from './qr';

const wrap: CSSProperties = { overflowWrap: 'anywhere' };
const cellWrap: CSSProperties = { overflowWrap: 'break-word', minWidth: '9em' };

/** Decorative image: a failed or blocked load simply disappears (receipts must print offline). */
function SafeImage({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return <img className={className} src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export type ReceiptDocumentProps = { model: ReceiptViewModel; paper: 'thermal' | 'a4'; fmt: (minor: number) => string; printCopy?: boolean };

function Qr({ url }: { url: string }) {
  const mods = qrModules(url);
  return <svg className="r-qr" viewBox={`0 0 ${mods.length} ${mods.length}`} shapeRendering="crispEdges" role="img" aria-label="Scan for the digital receipt"><rect width="100%" height="100%" fill="#fff" /><path d={qrPath(mods)} fill="#111" /></svg>;
}

function Detailed({ model: m, paper, fmt, printCopy }: ReceiptDocumentProps) {
  const style = { '--r-accent': m.theme.accent } as CSSProperties;
  const sig = m.footer.signature;
  return (
    <div className="receipt" data-paper={paper} data-preset="detailed" data-testid={printCopy ? undefined : 'receipt'} style={style}>
      {m.flags.demo ? <div className="r-flag">DEMO — NOT A REAL SALE</div> : null}
      {m.flags.provisionalLabel ? <div className="r-flag">{m.flags.provisionalLabel}</div> : null}
      <header className="r-inv-head">
        {m.header.logoUrl ? <SafeImage src={m.header.logoUrl} className="r-logo" /> : null}
        <div>
          <h3 style={wrap}>{m.header.title}</h3>
          <div style={wrap}>{m.header.storeName}</div>
          {m.header.address ? <div style={wrap}>{m.header.address}</div> : null}
          {m.header.contact.map((c) => <div key={c} style={wrap}>{c}</div>)}
          {m.header.taxId ? <div>Tax ID: {m.header.taxId}</div> : null}
        </div>
        <div className="r-inv-meta">
          <div className="r-inv-title">Invoice / Receipt</div>
          <div>No. <strong>{m.meta.number}</strong></div>
          <div>{new Date(m.meta.createdAt).toLocaleString()}</div>
          {m.meta.customer ? <div style={wrap}>Billed to: {m.meta.customer}</div> : null}
        </div>
      </header>
      {paper === 'a4' ? (
        <table className="r-table">
          <thead><tr><th scope="col">Item</th><th scope="col" className="r-num">Qty</th><th scope="col" className="r-num">Rate</th><th scope="col" className="r-num">Amount</th></tr></thead>
          <tbody>
            {m.lines.map((l) => (
              <tr key={l.id}>
                <td style={cellWrap}>{l.name}{l.sku ? <span className="r-desc"> · {l.sku}</span> : null}{l.description ? <div className="r-desc">{l.description}</div> : null}{l.warranty ? <div className="r-desc">{l.warranty}</div> : null}{l.returned ? <div className="r-desc">{l.returned} returned</div> : null}</td>
                <td className="r-num">{l.qtyLabel}</td>
                <td className="r-num">{fmt(l.unitPriceMinor)}{l.discountMinor ? <div className="r-desc">−{fmt(l.discountMinor)}</div> : null}</td>
                <td className="r-num">{fmt(l.totalMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="r-list">
          {m.lines.map((l) => (
            <div key={l.id} className="r-line">
              <div style={wrap}>{l.name}{l.sku ? ` (${l.sku})` : ''}</div>
              {l.description ? <div className="r-desc" style={wrap}>{l.description}</div> : null}
              {l.warranty ? <div className="r-desc">{l.warranty}</div> : null}
              {l.returned ? <div className="r-desc">{l.returned} returned</div> : null}
              <div className="r-row"><span>{l.qtyLabel} × {fmt(l.unitPriceMinor)}{l.discountMinor ? ` (−${fmt(l.discountMinor)})` : ''}</span><span>{fmt(l.totalMinor)}</span></div>
            </div>
          ))}
        </div>
      )}
      <div className="r-inv-sums">
        {m.taxBreakdown && paper !== 'a4' ? <div className="r-list">{m.taxBreakdown.map((b) => <div key={b.ratePct} className="r-row"><span>Tax {b.ratePct}% on {fmt(b.taxableMinor)}</span><span>{fmt(b.taxMinor)}</span></div>)}</div> : m.taxBreakdown ? (
          <table className="r-table r-tax">
            <thead><tr><th scope="col">Tax</th><th scope="col" className="r-num">Taxable</th><th scope="col" className="r-num">Amount</th></tr></thead>
            <tbody>{m.taxBreakdown.map((b) => <tr key={b.ratePct}><td>Tax {b.ratePct}%</td><td className="r-num">{fmt(b.taxableMinor)}</td><td className="r-num">{fmt(b.taxMinor)}</td></tr>)}</tbody>
          </table>
        ) : <div />}
        <div className="r-totals">
          {m.totals.map((t) => (
            <div key={t.label} className="r-row" style={t.kind === 'total' ? { fontSize: '1.2em', fontWeight: 800 } : undefined}>
              <span>{t.label}</span><span>{t.kind === 'discount' ? '−' : t.kind === 'rounding' ? (t.valueMinor > 0 ? '+' : '−') : ''}{fmt(t.kind === 'rounding' ? Math.abs(t.valueMinor) : t.valueMinor)}</span>
            </div>
          ))}
        </div>
      </div>
      {m.payments.length ? <div className="r-pay">{m.payments.map((p) => (
        <div key={p.id}>
          <div className="r-row"><span>{p.label}</span><span>{fmt(p.amountMinor)}</span></div>
          {p.reference ? <div className="r-desc">Ref: {p.reference}</div> : null}
          {p.changeMinor ? <div className="r-row"><span>Change</span><span>{fmt(p.changeMinor)}</span></div> : null}
          {p.manual ? <div className="r-desc">Confirmed manually by cashier</div> : null}
        </div>
      ))}</div> : null}
      {m.footer.warrantyNotes ? <section className="r-note"><strong>Warranty</strong><div style={wrap}>{m.footer.warrantyNotes}</div></section> : null}
      {m.footer.terms ? <section className="r-note"><strong>Terms</strong><div style={wrap}>{m.footer.terms}</div></section> : null}
      {m.footer.text ? <div className="r-center" style={wrap}>{m.footer.text}</div> : null}
      <div className="r-inv-foot">
        {sig ? <div className="r-sigs">
          {sig.customer ? <div className="r-sig"><span className="r-sigline" /><div>Customer signature</div></div> : null}
          {sig.authorised ? <div className="r-sig"><span className="r-sigline" /><div>{sig.label || 'Authorised signatory'}</div></div> : null}
        </div> : <div />}
        {m.footer.qrUrl ? <Qr url={m.footer.qrUrl} /> : null}
      </div>
    </div>
  );
}

/** Renders a ReceiptViewModel. All merchant text is a React text node (never HTML). */
export function ReceiptDocument(props: ReceiptDocumentProps) {
  const { model: m, paper, fmt, printCopy } = props;
  const gift = m.flags.gift;
  if (m.theme.preset === 'detailed' && !gift) return <Detailed {...props} />;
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
          {m.taxBreakdown ? <><hr />{m.taxBreakdown.map((b) => <div key={b.ratePct} className="r-row"><span>Tax {b.ratePct}% on {fmt(b.taxableMinor)}</span><span>{fmt(b.taxMinor)}</span></div>)}</> : null}
          {m.footer.text ? <><hr /><div className="r-center" style={wrap}>{m.footer.text}</div></> : null}
          {m.footer.warrantyNotes ? <><hr /><div className="r-desc" style={wrap}><strong>Warranty</strong> {m.footer.warrantyNotes}</div></> : null}
          {m.footer.terms ? <div className="r-desc" style={{ ...wrap, marginTop: 6 }}><strong>Terms</strong> {m.footer.terms}</div> : null}
          {m.footer.signature ? (
            <div className="r-sigs" style={{ marginTop: 20 }}>
              {m.footer.signature.customer ? <div className="r-sig"><span className="r-sigline" /><div>Customer signature</div></div> : null}
              {m.footer.signature.authorised ? <div className="r-sig"><span className="r-sigline" /><div>{m.footer.signature.label || 'Authorised signatory'}</div></div> : null}
            </div>
          ) : null}
          {m.footer.qrUrl ? <div className="r-center" style={{ marginTop: 8 }}><Qr url={m.footer.qrUrl} /></div> : null}
        </>
      )}
    </div>
  );
}

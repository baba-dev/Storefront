import { useState } from 'react';
import { Copy, Printer, Share2 } from 'lucide-react';
import { Button, Select, useToast } from '@storefront/ui';
import type { Receipt as ReceiptData } from '../../api';
import { giftReceiptText, receiptText, tenderLabel } from '../../lib/receipt-text';
import { useMoney } from '../../components/useMoney';
import { useSession } from '../../state/session';
import { useLineLabels } from '../../lib/useLineLabels';
import { usePrefs } from '../../state/prefs';
import { printEscPosReceipt } from '../../lib/printer';
import { ReceiptShareControls } from './SharedReceipt';

export type Paper = 'thermal' | 'a4';
const PAPER_KEY = 'storefront-paper';
const readPaper = (): Paper => { try { return localStorage.getItem(PAPER_KEY) === 'a4' ? 'a4' : 'thermal'; } catch { return 'thermal'; } };

/** Receipt rendered ONLY from server-provided data (or clearly flagged as provisional). */
export function ReceiptView({ receipt, paper, demo, provisionalLabel, printCopy, gift }: { receipt: ReceiptData; paper: Paper; demo?: boolean; provisionalLabel?: string; printCopy?: boolean; gift?: boolean }) {
  const { fmt } = useMoney();
  const o = receipt.order;
  const labelOf = useLineLabels(o.lines);
  if(gift&&!provisionalLabel)return <div className="receipt" data-paper={paper} data-testid={printCopy?undefined:'receipt'}>{giftReceiptText(receipt,{demo}).split('\n').map((line,i)=><div key={i} style={{overflowWrap:'anywhere',marginBottom:4}}>{line}</div>)}</div>;
  return (
    <div className="receipt" data-paper={paper} data-testid={printCopy ? undefined : 'receipt'}>
      {demo ? <div className="r-flag">DEMO — NOT A REAL SALE</div> : null}
      {provisionalLabel ? <div className="r-flag">{provisionalLabel}</div> : null}
      <h3>{receipt.organization.receiptHeader ?? receipt.organization.name}</h3>
      <div className="r-center">{receipt.store.name}</div>
      {receipt.store.address ? <div className="r-center">{receipt.store.address}</div> : null}
      {receipt.organization.taxId ? <div className="r-center">Tax ID: {receipt.organization.taxId}</div> : null}
      <hr />
      <div className="r-row"><span>Receipt</span><strong>{o.number}</strong></div>
      <div className="r-row"><span>Date</span><span>{new Date(o.createdAt).toLocaleString()}</span></div>
      {o.customerName ? <div className="r-row"><span>Customer</span><span>{o.customerName}{o.customerTaxId ? ` (${o.customerTaxId})` : ''}</span></div> : null}
      <hr />
      {o.lines.map((l) => (
        <div key={l.id} style={{ marginBottom: 4 }}>
          <div>{labelOf(l).name}{labelOf(l).sku ? ` (${labelOf(l).sku})` : ''}</div>
          <div className="r-row"><span>{l.quantityScale&&l.quantityScale>1?`${l.quantity/l.quantityScale} ${l.unit??''}`:l.quantity} × {fmt(l.unitPriceMinor)}{l.quantityScale&&l.quantityScale>1?`/${l.unit??'unit'}`:''}{l.discountMinor ? ` (−${fmt(l.discountMinor)})` : ''}</span><span>{fmt(l.totalMinor)}</span></div>
        </div>
      ))}
      <hr />
      <div className="r-row"><span>Subtotal</span><span>{fmt(o.subtotalMinor)}</span></div>
      {o.discountMinor ? <div className="r-row"><span>Discount</span><span>−{fmt(o.discountMinor)}</span></div> : null}
      <div className="r-row"><span>Tax</span><span>{fmt(o.taxMinor)}</span></div>
      {o.roundingMinor ? <div className="r-row"><span>Rounding</span><span>{o.roundingMinor > 0 ? '+' : '−'}{fmt(Math.abs(o.roundingMinor))}</span></div> : null}
      <div className="r-row" style={{ fontSize: '1.2em', fontWeight: 800 }}><span>TOTAL</span><span>{fmt(o.totalMinor)}</span></div>
      <hr />
      {o.payments.map((p) => (
        <div key={p.id}>
          <div className="r-row"><span>{p.amountMinor < 0 ? 'Refund · ' : ''}{tenderLabel[p.method]}</span><span>{fmt(p.amountMinor)}</span></div>
          {p.reference ? <div className="muted" style={{ fontSize: '.85em' }}>Ref: {p.reference}</div> : null}
          {p.changeMinor ? <div className="r-row"><span>Change</span><span>{fmt(p.changeMinor)}</span></div> : null}
          {p.confirmedBy === 'cashier' && p.method !== 'cash' ? <div className="muted" style={{ fontSize: '.85em' }}>Confirmed manually by cashier</div> : null}
        </div>
      ))}
      {receipt.organization.receiptFooter ? <><hr /><div className="r-center">{receipt.organization.receiptFooter}</div></> : null}
    </div>
  );
}

/** Actions + hidden print sheet. Supports browser print and ESC/POS WebSerial/WebUSB thermal printing. */
export function ReceiptActions({ receipt, provisionalLabel }: { receipt: ReceiptData; provisionalLabel?: string }) {
  const { fmt } = useMoney();
  const { mode } = useSession();
  const { printerTransport, printerCols } = usePrefs();
  const toast = useToast();
  const [paper, setPaper] = useState<Paper>(readPaper);
  const [printing, setPrinting] = useState(false);
  const [gift,setGift]=useState(false);
  const demo = mode === 'demo';
  const canShare = !provisionalLabel && ['completed','partially_returned','returned'].includes(receipt.order.status);
  const giftMode=canShare&&gift;
  const text = giftMode ? giftReceiptText(receipt,{demo}) : receiptText(receipt, fmt, { demo });
  const choose = (p: Paper) => { setPaper(p); try { localStorage.setItem(PAPER_KEY, p); } catch { /* ignore */ } };

  const printThermal = async () => {
    setPrinting(true);
    try {
      await printEscPosReceipt(receipt, fmt, {
        transport: printerTransport,
        widthCols: printerCols,
        openDrawer: false, // Receipt copies never pulse the drawer.
        demo,
      });
      toast.show('Sent to thermal printer');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Thermal print failed', 'danger');
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="stack sf-no-print">
      <ReceiptView receipt={receipt} paper="thermal" demo={demo} provisionalLabel={provisionalLabel} gift={giftMode} />
      <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
        {canShare?<Select aria-label="Receipt type" value={giftMode?'gift':'standard'} onChange={e=>setGift(e.target.value==='gift')} style={{width:'auto'}}><option value="standard">Standard receipt</option><option value="gift">Gift receipt (no prices)</option></Select>:null}
        <label className="sr-only sf-sr-only" htmlFor="paper">Paper size</label>
        <Select id="paper" value={paper} onChange={(e) => choose(e.target.value as Paper)} style={{ width: 'auto' }}>
          <option value="thermal">Thermal (80 mm)</option><option value="a4">A4</option>
        </Select>
        <Button variant="secondary" icon={<Printer size={18} aria-hidden />} disabled={!canShare} onClick={() => window.print()}>Print / Save PDF</Button>
        {printerTransport !== 'browser' && canShare && !giftMode ? (
          <>
            <Button variant="primary" loading={printing} icon={<Printer size={18} aria-hidden />} onClick={() => void printThermal()}>
              ESC/POS Print
            </Button>

          </>
        ) : null}
        <Button disabled={!canShare} variant="secondary" icon={typeof navigator.share === 'function' ? <Share2 size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
          onClick={async () => {
            try {
              if (typeof navigator.share === 'function') await navigator.share({ title: `${giftMode?'Gift receipt':'Receipt'} ${receipt.order.number}`, text });
              else { await navigator.clipboard.writeText(text); toast.show('Receipt copied to clipboard'); }
            } catch { /* user cancelled share */ }
          }}>{typeof navigator.share === 'function' ? 'Share' : 'Copy text'}</Button>
      </div>
      {canShare&&!demo?<ReceiptShareControls key={receipt.order.id+String(giftMode)} orderId={receipt.order.id} gift={giftMode} orderNumber={receipt.order.number} merchant={receipt.organization?.name}/>:null}
      <div className="receipt-sheet" data-paper={paper} aria-hidden="true"><ReceiptView receipt={receipt} paper={paper} demo={demo} provisionalLabel={provisionalLabel} gift={giftMode} printCopy /></div>
    </div>
  );
}

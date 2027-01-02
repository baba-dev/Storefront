import { useState } from 'react';
import { Copy, Printer, Share2 } from 'lucide-react';
import { Button, Select, useToast } from '@storefront/ui';
import type { Receipt as ReceiptData } from '../../api';
import { giftReceiptText, receiptText, templateFor } from '../../lib/receipt-text';
import { ReceiptDocument } from '../../lib/receipt/html';
import { buildReceiptModel } from '../../lib/receipt/model';
import type { ReceiptTemplate } from '../../lib/receipt/template';
import { useMoney } from '../../components/useMoney';
import { useSession } from '../../state/session';
import { useLineLabels } from '../../lib/useLineLabels';
import { usePrefs } from '../../state/prefs';
import { printEscPosReceipt } from '../../lib/printer';
import { ReceiptShareControls } from './SharedReceipt';

export type Paper = 'thermal' | 'a4';
const PAPER_KEY = 'storefront-paper';
const readPaper = (fallback: Paper = 'thermal'): Paper => { try { const v = localStorage.getItem(PAPER_KEY); return v === 'a4' || v === 'thermal' ? v : fallback; } catch { return fallback; } };

/** Receipt rendered ONLY from server-provided data (or clearly flagged as provisional). */
export function ReceiptView({ receipt, paper, demo, provisionalLabel, printCopy, gift, template, shareUrl }: { receipt: ReceiptData; paper: Paper; demo?: boolean; provisionalLabel?: string; printCopy?: boolean; gift?: boolean; template?: ReceiptTemplate; shareUrl?: string }) {
  const { fmt } = useMoney();
  const labelOf = useLineLabels(receipt.order.lines);
  if(gift&&!provisionalLabel)return <div className="receipt" data-paper={paper} data-testid={printCopy?undefined:'receipt'}>{giftReceiptText(receipt,{demo}).split('\n').map((line,i)=><div key={i} style={{overflowWrap:'anywhere',marginBottom:4}}>{line}</div>)}</div>;
  const model = buildReceiptModel(receipt, templateFor(receipt, template), { demo, provisionalLabel, gift, shareUrl, labelOf });
  return <ReceiptDocument model={model} paper={paper} fmt={fmt} printCopy={printCopy} />;
}

/** Actions + hidden print sheet. Supports browser print and ESC/POS WebSerial/WebUSB thermal printing. */
export function ReceiptActions({ receipt, provisionalLabel }: { receipt: ReceiptData; provisionalLabel?: string }) {
  const { fmt } = useMoney();
  const { mode } = useSession();
  const { printerTransport, printerCols } = usePrefs();
  const toast = useToast();
  const [paper, setPaper] = useState<Paper>(() => readPaper(templateFor(receipt).defaultPaper));
  const [printing, setPrinting] = useState(false);
  const [gift,setGift]=useState(false);
  const [shareUrl,setShareUrl]=useState<string|null>(null);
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
      {!giftMode && receipt.order.loyaltyBalance!=null && <section className="wallet-receipt" aria-label="Customer balance at purchase">
        <div className="wallet-row">Credit after sale <strong>{fmt(receipt.order.storeCreditBalanceMinor??0)}</strong></div>
        <div className="wallet-row">Points after sale <strong>{receipt.order.loyaltyBalance.toLocaleString()}</strong></div>
        <small>{receipt.order.loyaltyEarnedPoints} earned · {receipt.order.loyaltyRedeemedPoints} used</small>
      </section>}
      <ReceiptView receipt={receipt} paper="thermal" demo={demo} provisionalLabel={provisionalLabel} gift={giftMode} shareUrl={shareUrl??undefined} />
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
      {canShare&&!demo?<ReceiptShareControls key={receipt.order.id+String(giftMode)} orderId={receipt.order.id} gift={giftMode} orderNumber={receipt.order.number} merchant={receipt.organization?.name} onLink={setShareUrl}/>:null}
      <div className="receipt-sheet" data-paper={paper} aria-hidden="true"><ReceiptView receipt={receipt} paper={paper} demo={demo} provisionalLabel={provisionalLabel} gift={giftMode} shareUrl={shareUrl??undefined} printCopy /></div>
    </div>
  );
}

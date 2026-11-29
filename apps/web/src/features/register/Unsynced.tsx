import { useState } from 'react';
import { CloudOff, RefreshCw, Undo2, Trash2 } from 'lucide-react';
import { Banner, Button, ConfirmDialog, Dialog, StatusBadge, useToast } from '@storefront/ui';
import { deletePendingSale, listPendingSales, useLiveQuery, type PendingSaleRecord } from '../../lib/offline-db';
import { retryPendingSale, type SaleSummary } from '../../state/sales-queue';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { useConnectivity } from '../../state/connectivity';
import type { CheckoutBody, Receipt } from '../../api';
import type { Sellable } from './catalog';
import { useCart } from '../../state/cart';

const label = (r: PendingSaleRecord) => r.status === 'conflict' ? 'Rejected by the server — needs your review' : r.status === 'provisional' ? 'Provisional cash sale — NOT recorded by the server' : r.status === 'syncing' ? 'Sending…' : 'Payment attempt unconfirmed — the server may or may not have it';
const tone = (r: PendingSaleRecord) => (r.status === 'conflict' ? 'danger' : 'warn') as 'danger' | 'warn';

export function UnsyncedSales({ catalog, onReceipt }: { catalog: Sellable[]; onReceipt: (r: Receipt) => void }) {
  const { api, accountId } = useSession();
  const { fmt } = useMoney();
  const toast = useToast();
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const rows = useLiveQuery(() => listPendingSales(accountId), [accountId], [] as PendingSaleRecord[]);
  const [open, setOpen] = useState(false);
  const [discard, setDiscard] = useState<PendingSaleRecord | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const cart = useCart();
  if (rows.length === 0) return null;
  const conflicts = rows.filter((r) => r.status === 'conflict').length;

  const retry = async (rec: PendingSaleRecord) => {
    setBusyKey(rec.key);
    const res = await retryPendingSale(api, rec);
    setBusyKey(null);
    if (res.outcome === 'confirmed') { toast.show('The server confirmed this sale.'); onReceipt(res.receipt); }
    else toast.show(res.error.message, 'danger');
  };
  const toCart = async (rec: PendingSaleRecord) => {
    const body = JSON.parse(rec.bodyJson) as CheckoutBody;
    for (const l of body.lines) {
      const item = catalog.find((c) => c.variantId === l.variantId);
      if (item) cart.add({ variantId: item.variantId, name: item.name, sku: item.sku, unitPriceMinor: item.priceMinor, taxRateBps: item.taxRateBps, trackStock: item.trackStock }, l.quantity);
    }
    await deletePendingSale(rec.key);
    toast.show('Items returned to the cart. Review and charge again.');
  };

  return (
    <>
      <Banner tone={conflicts ? 'danger' : 'warn'} title={`${rows.length} sale${rows.length === 1 ? '' : 's'} not confirmed by the server.`}
        actions={<><Button size="sm" variant="secondary" onClick={() => setOpen(true)} icon={<CloudOff size={16} aria-hidden />}>Review</Button></>}>
        {online ? 'We retry automatically. Nothing here has been recorded as paid.' : 'You are offline. These stay safely on this device until the server accepts them.'}
      </Banner>
      <Dialog wide open={open} onClose={() => setOpen(false)} title="Unsynced sales" description="Sales saved on this device that the server has not confirmed. They are never counted as synced.">
        <ul className="list" data-testid="unsynced-list">
          {rows.map((r) => {
            const s = JSON.parse(r.summaryJson) as SaleSummary;
            return (
              <li key={r.key} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div className="stack" style={{ gap: 4, flex: 1, minWidth: 220 }}>
                  <StatusBadge tone={tone(r)}>{label(r)}</StatusBadge>
                  <strong className="mono">{fmt(s.estimatedTotalMinor)} <span className="muted" style={{ fontWeight: 400 }}>(estimate) · {s.itemCount} item{s.itemCount === 1 ? '' : 's'} · {s.method === 'cash' ? 'Cash' : s.method}</span></strong>
                  <small>{s.lines.map((l) => `${l.quantity}× ${l.name}`).join(', ')}</small>
                  {r.errorMessage ? <small className="sf-error-text">{r.errorMessage}</small> : null}
                  <small>Reference {r.idempotencyKey.slice(0, 8)} · attempts {r.attempts}</small>
                </div>
                <div className="row">
                  {r.status !== 'conflict' ? <Button size="sm" variant="secondary" icon={<RefreshCw size={16} aria-hidden />} loading={busyKey === r.key} disabled={!online} onClick={() => void retry(r)}>Retry now</Button> : null}
                  {r.status === 'conflict' ? <Button size="sm" variant="secondary" icon={<Undo2 size={16} aria-hidden />} onClick={() => void toCart(r)}>Return to cart</Button> : null}
                  <Button size="sm" variant="danger-quiet" icon={<Trash2 size={16} aria-hidden />} onClick={() => setDiscard(r)}>Discard</Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Dialog>
      <ConfirmDialog open={!!discard} title="Discard this sale?" tone="danger" confirmLabel="Discard sale"
        message="Discarding removes it from this device. If the customer already paid, record the sale another way first. If the server already recorded it, it will remain in Orders."
        onCancel={() => setDiscard(null)} onConfirm={async () => { if (discard) await deletePendingSale(discard.key); setDiscard(null); }} />
    </>
  );
}

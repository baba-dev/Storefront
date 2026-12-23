import { PartyPopper } from 'lucide-react';
import { Button } from '@storefront/ui';

/** The "ready to sell" moment. Receipts are optional and come after it, never before. */
export function ReadyStep({ onSell, onPolish }: { onSell: () => void; onPolish: () => void }) {
  return (
    <div className="stack" role="status" aria-live="polite">
      <div className="ob-ready-mark" aria-hidden><PartyPopper size={28} /></div>
      <div><h2>You're ready to sell</h2><p className="muted">Your register is open. Ring a sale now, or take a minute to make your receipts look like your brand.</p></div>
      <div className="row"><Button onClick={onSell}>Ring your first sale</Button><Button variant="secondary" onClick={onPolish}>Polish your receipts (1 min)</Button></div>
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowUpRight, X } from 'lucide-react';

export type GettingStartedItem = { id: 'verify' | 'products' | 'receipts' | 'team' | 'printer'; done: boolean; label: string; to: string };

const key = (orgId: string) => `storefront-getting-started-dismissed:${orgId}`;
const wasDismissed = (orgId: string) => { try { return localStorage.getItem(key(orgId)) === '1'; } catch { return false; } };

/** Dismissible dashboard checklist for anything the owner skipped during setup. Hidden when empty or dismissed. */
export function GettingStarted({ items, orgId }: { items: GettingStartedItem[]; orgId: string }) {
  const [hidden, setHidden] = useState(() => wasDismissed(orgId));
  const pending = items.filter((i) => !i.done);
  if (hidden || pending.length === 0) return null;
  const dismiss = () => { try { localStorage.setItem(key(orgId), '1'); } catch { /* private mode: hide for this visit only */ } setHidden(true); };
  return (
    <section className="ob-checklist" aria-label="Getting started">
      <header>
        <div><span className="eyebrow">GETTING STARTED</span><h2>A few things left to make it yours</h2></div>
        <button type="button" className="ob-dismiss" aria-label="Dismiss getting started" onClick={dismiss}><X size={18} aria-hidden /></button>
      </header>
      <ul>
        {pending.map((i) => <li key={i.id}><Link to={i.to}>{i.label}<ArrowUpRight size={16} aria-hidden /></Link></li>)}
      </ul>
    </section>
  );
}

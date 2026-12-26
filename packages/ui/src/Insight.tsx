import { useId, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus, X } from 'lucide-react';
import { cn } from './cn';

/**
 * Change versus the previous period. `invert` is for measures where lower is better (refunds, cost, shrinkage),
 * so a fall reads as good news. With nothing to compare against it says so instead of inventing a percentage.
 */
export function Delta({ current, previous, invert, label = 'previous period', className }: {
  current: number; previous: number | null | undefined; invert?: boolean; label?: string; className?: string;
}) {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) {
    const text = current === 0 ? `No change versus ${label}` : `New: nothing in the ${label}`;
    return <span className={cn('sf-delta sf-delta-flat', className)} title={text}><Minus size={12} aria-hidden /><span>{current === 0 ? '0%' : 'New'}</span><span className="sf-sr-only"> {text}</span></span>;
  }
  const change = ((current - previous) / Math.abs(previous)) * 100;
  const rounded = Math.round(change * 10) / 10;
  const flat = rounded === 0;
  const up = rounded > 0;
  const good = flat ? null : invert ? !up : up;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  const text = flat ? `No change versus ${label}` : `${up ? 'Up' : 'Down'} ${Math.abs(rounded)}% versus ${label}`;
  return (
    <span className={cn('sf-delta', flat ? 'sf-delta-flat' : good ? 'sf-delta-good' : 'sf-delta-bad', className)} title={text}>
      <Icon size={13} aria-hidden /><span aria-hidden>{`${up ? '+' : ''}${Math.abs(rounded) >= 1000 ? Math.round(rounded) : rounded}%`}</span><span className="sf-sr-only">{text}</span>
    </span>
  );
}

/** A small group of mutually exclusive choices, such as a period or a view mode. */
export function Segmented<T extends string>({ label, value, onChange, options, size = 'md' }: {
  label: string; value: T; onChange: (v: T) => void; options: { id: T; label: ReactNode; title?: string }[]; size?: 'sm' | 'md';
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={cn('sf-seg', size === 'sm' && 'sf-seg-sm')}>
      {options.map((o) => (
        <label key={o.id} className="sf-seg-opt" title={o.title}>
          <input type="radio" name={name} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

export type Chip = { id: string; label: ReactNode; onRemove: () => void };
/** Active filters as removable chips, with one control to clear them all. */
export function FilterChips({ chips, onClear }: { chips: Chip[]; onClear?: () => void }) {
  if (chips.length === 0) return null;
  return (
    <ul className="sf-chips" aria-label="Active filters">
      {chips.map((c) => (
        <li key={c.id} className="sf-chip">
          <span>{c.label}</span>
          <button type="button" aria-label={`Remove filter: ${typeof c.label === 'string' ? c.label : c.id}`} onClick={c.onRemove}><X size={12} aria-hidden /></button>
        </li>
      ))}
      {onClear && chips.length > 1 ? <li><button type="button" className="sf-chip-clear" onClick={onClear}>Clear all</button></li> : null}
    </ul>
  );
}

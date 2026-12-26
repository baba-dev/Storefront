import {
  cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type FocusEvent, type KeyboardEvent, type ReactElement, type ReactNode,
} from 'react';
import { Info } from 'lucide-react';
import { cn } from './cn';

type Placement = { side: 'top' | 'bottom'; align: 'start' | 'center' | 'end' };
type TriggerProps = { 'aria-describedby'?: string; onFocus?: (e: FocusEvent) => void; onBlur?: (e: FocusEvent) => void; onKeyDown?: (e: KeyboardEvent) => void };

/**
 * Accessible tooltip for any single focusable child. Opens on hover and focus, closes on blur, mouse leave and Escape
 * (WCAG 1.4.13: dismissable, hoverable and persistent). The bubble flips and aligns so it stays inside the viewport.
 */
export function Tooltip({ content, children, className }: { content: ReactNode; children: ReactElement<TriggerProps>; className?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<Placement>({ side: 'top', align: 'center' });

  const reposition = useCallback(() => {
    const w = wrap.current?.getBoundingClientRect(), b = bubble.current?.getBoundingClientRect();
    if (!w || !b) return;
    const side = w.top - b.height - 12 < 8 && window.innerHeight - w.bottom > b.height + 12 ? 'bottom' : 'top';
    const centre = w.left + w.width / 2;
    const align = centre - b.width / 2 < 8 ? 'start' : centre + b.width / 2 > window.innerWidth - 8 ? 'end' : 'center';
    setPlace((p) => (p.side === side && p.align === align ? p : { side, align }));
  }, []);

  useLayoutEffect(() => { if (open) reposition(); }, [open, reposition]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', reposition);
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('resize', reposition); };
  }, [open, reposition]);

  const child = cloneElement(children, {
    'aria-describedby': [children.props['aria-describedby'], open ? id : undefined].filter(Boolean).join(' ') || undefined,
    onFocus: (e: FocusEvent) => { children.props.onFocus?.(e); setOpen(true); },
    onBlur: (e: FocusEvent) => { children.props.onBlur?.(e); setOpen(false); },
  });
  return (
    <span ref={wrap} className={cn('sf-tip', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {child}
      {open ? <span ref={bubble} id={id} role="tooltip" className={cn('sf-tip-bubble', `sf-tip-${place.side}`, `sf-tip-${place.align}`)}>{content}</span> : null}
    </span>
  );
}

/**
 * The small "i" next to a label. A real button so keyboard and touch users can open it; tapping toggles it,
 * which is what makes it usable on a tablet where there is no hover.
 */
export function InfoTip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const [pinned, setPinned] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!pinned) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setPinned(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [pinned]);
  return (
    <span ref={wrap} className={cn('sf-info', className)}>
      <Tooltip content={children}>
        <button type="button" className="sf-info-btn" aria-label={`About ${label}`} aria-expanded={pinned} onClick={() => setPinned((v) => !v)} onKeyDown={(e) => { if (e.key === 'Escape') setPinned(false); }}>
          <Info size={14} aria-hidden />
        </button>
      </Tooltip>
      {pinned ? <span id={id} className="sf-sr-only" role="status">{children}</span> : null}
    </span>
  );
}

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

export type MenuEntry =
  | { type?: 'item'; id: string; label: string; icon?: ReactNode; onSelect: () => void; checked?: boolean; current?: boolean }
  | { type: 'label'; id: string; label: string }
  | { type: 'separator'; id: string };

/** Dropdown menu button with arrow-key navigation, Esc and outside-click dismissal. */
export function Dropdown({ trigger, entries, align = 'right', up, triggerClassName, triggerLabel }: {
  trigger: ReactNode; entries: MenuEntry[]; align?: 'left' | 'right'; up?: boolean; triggerClassName?: string; triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    wrap.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const items = Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { setOpen(false); wrap.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="sf-menu-wrap" ref={wrap} onKeyDown={onKey}>
      <button type="button" className={triggerClassName ?? 'sf-btn sf-btn-secondary'} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-label={triggerLabel} onClick={() => setOpen((v) => !v)}>
        {trigger}
      </button>
      {open ? (
        <div id={menuId} role="menu" className={cn('sf-menu', align === 'left' && 'sf-left', up && 'sf-up')}>
          {entries.map((entry) => {
            if (entry.type === 'separator') return <div key={entry.id} className="sf-menu-sep" role="separator" />;
            if (entry.type === 'label') return <div key={entry.id} className="sf-menu-label" role="presentation">{entry.label}</div>;
            const role = entry.checked !== undefined ? 'menuitemradio' : 'menuitem';
            return (
              <button key={entry.id} type="button" role={role} className="sf-menu-item" aria-checked={entry.checked} aria-current={entry.current ? 'true' : undefined} tabIndex={-1}
                onClick={() => { setOpen(false); entry.onSelect(); }}>
                {entry.icon}{entry.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Lightweight anchored popover for small forms (e.g. discount entry). */
export function Popover({ trigger, children, label, triggerClassName }: { trigger: ReactNode; children: (close: () => void) => ReactNode; label: string; triggerClassName?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  return (
    <div className="sf-menu-wrap" ref={wrap} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button type="button" className={triggerClassName ?? 'sf-btn sf-btn-secondary'} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}>{trigger}</button>
      {open ? <div id={id} role="group" aria-label={label} className="sf-popover">{children(() => setOpen(false))}</div> : null}
    </div>
  );
}

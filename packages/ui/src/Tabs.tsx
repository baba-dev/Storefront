import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export type TabItem = { id: string; label: string; panel: ReactNode };

/** WAI-ARIA tabs with roving tabindex and arrow/Home/End navigation. */
export function Tabs({ items, value, onChange, label }: { items: TabItem[]; value: string; onChange: (id: string) => void; label: string }) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (index: number) => {
    const item = items[(index + items.length) % items.length];
    if (item) { onChange(item.id); refs.current[item.id]?.focus(); }
  };
  const onKey = (e: KeyboardEvent, index: number) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); move(index + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); move(index - 1); }
    else if (e.key === 'Home') { e.preventDefault(); move(0); }
    else if (e.key === 'End') { e.preventDefault(); move(items.length - 1); }
  };
  const active = items.find((i) => i.id === value) ?? items[0];
  return (
    <div>
      <div role="tablist" aria-label={label} className="sf-tabs-list">
        {items.map((item, index) => (
          <button key={item.id} ref={(el) => { refs.current[item.id] = el; }} role="tab" type="button" className="sf-tab"
            id={`${base}-tab-${item.id}`} aria-controls={`${base}-panel-${item.id}`} aria-selected={item.id === active?.id}
            tabIndex={item.id === active?.id ? 0 : -1} onClick={() => onChange(item.id)} onKeyDown={(e) => onKey(e, index)}>
            {item.label}
          </button>
        ))}
      </div>
      {active ? <div role="tabpanel" className="sf-tabpanel" id={`${base}-panel-${active.id}`} aria-labelledby={`${base}-tab-${active.id}`} tabIndex={0}>{active.panel}</div> : null}
    </div>
  );
}

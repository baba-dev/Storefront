import { useId, useMemo, useState } from 'react';

export type ComboOption = { value: string; label: string; hint?: string };

/** ARIA 1.2 editable combobox with listbox popup (select-only-ish: value must come from options). */
export function Combobox({ label, options, value, onChange, placeholder, id, emptyText = 'No matches' }: {
  label: string; options: ComboOption[]; value: string | null; onChange: (value: string | null) => void; placeholder?: string; id?: string; emptyText?: string;
}) {
  const auto = useId();
  const inputId = id ?? auto;
  const listId = `${inputId}-list`;
  const selected = options.find((o) => o.value === value) ?? null;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const choose = (opt: ComboOption | undefined) => {
    if (!opt) return;
    onChange(opt.value); setQuery(''); setOpen(false);
  };
  const shown = open ? query : selected?.label ?? '';

  return (
    <div className="sf-combo">
      <input
        id={inputId} className="sf-input" role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && filtered[active] ? `${inputId}-opt-${active}` : undefined} autoComplete="off"
        placeholder={placeholder} value={shown}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, filtered.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open) { e.preventDefault(); choose(filtered[active]); }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
        }}
      />
      {open ? (
        <ul id={listId} role="listbox" aria-label={label} className="sf-listbox">
          {filtered.length === 0 ? <li className="sf-option-empty" role="presentation">{emptyText}</li> : filtered.map((o, i) => (
            <li key={o.value} id={`${inputId}-opt-${i}`} role="option" aria-selected={i === active} className="sf-option"
              onMouseDown={(e) => { e.preventDefault(); choose(o); }} onMouseEnter={() => setActive(i)}>
              {o.label}{o.hint ? <small>{o.hint}</small> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

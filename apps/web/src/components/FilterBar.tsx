import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import { Field, FilterChips, SearchInput, type Chip } from '@storefront/ui';

/**
 * The same filter layout on every list: search and quick actions on top, the filters beneath, and the active
 * filters as removable chips so it is always clear why a list is shorter than expected.
 */
export function FilterBar({ searchLabel, placeholder, search, onSearch, searchRef, filters, chips, onClear, actions, searchHelp }: {
  searchLabel: string; placeholder: string; search: string; onSearch: (v: string) => void; searchRef?: React.Ref<HTMLInputElement>;
  filters?: ReactNode; chips: Chip[]; onClear: () => void; actions?: ReactNode; searchHelp?: ReactNode;
}) {
  return (
    <div className="filter-panel" style={{ padding: '16px 18px', borderBottom: '1px solid var(--line)' }}>
      <div className="sf-toolbar">
        <Field label={searchLabel} hint={searchHelp} className="sf-toolbar-grow">
          <SearchInput ref={searchRef} icon={<Search size={18} aria-hidden />} placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} />
        </Field>
        {actions ? <div className="sf-toolbar-end">{actions}</div> : null}
      </div>
      {filters ? <div className="sf-toolbar sf-toolbar-top">{filters}</div> : null}
      <FilterChips chips={chips} onClear={onClear} />
    </div>
  );
}

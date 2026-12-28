import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from './cn';
import { EmptyState, LoadingBlock } from './Display';
import { InfoTip } from './Tooltip';

export type Column<T> = {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Provide to make the column sortable. */
  sortValue?: (row: T) => string | number;
  align?: 'right';
  width?: number | string;
  /** Optional explanation shown from a small info button beside the header. */
  help?: ReactNode;
};

/** Basic semantic table. */
export function Table({ caption, children }: { caption: string; children: ReactNode }) {
  return <div className="sf-table-wrap"><table className="sf-table"><caption className="sf-sr-only">{caption}</caption>{children}</table></div>;
}

/** Accessible, sortable data grid; row activation works with mouse, touch, Enter and Space. */
export function DataGrid<T>({ caption, columns, rows, rowKey, onRowActivate, loading, emptyTitle = 'Nothing here yet', emptyBody, footer, initialSort }: {
  caption: string; columns: Column<T>[]; rows: T[] | undefined; rowKey: (row: T) => string;
  onRowActivate?: (row: T) => void; loading?: boolean; emptyTitle?: string; emptyBody?: ReactNode; footer?: ReactNode;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
}) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);
  const sorted = useMemo(() => {
    if (!rows) return [];
    const col = columns.find((c) => c.key === sort?.key);
    if (!sort || !col?.sortValue) return rows;
    const get = col.sortValue;
    return [...rows].sort((a, b) => {
      const x = get(a); const y = get(b);
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [rows, columns, sort]);

  if (loading) return <LoadingBlock rows={5} label={`Loading ${caption}`} />;
  if (!rows || rows.length === 0) return <EmptyState title={emptyTitle}>{emptyBody}</EmptyState>;

  return (
    <>
      <Table caption={caption}>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th key={c.key} scope="col" className={cn(c.align === 'right' && 'sf-right')} style={{ width: c.width }}
                  aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.sortValue ? 'none' : undefined}>
                  {c.sortValue ? (
                    <button type="button" onClick={() => setSort(active && sort!.dir === 'asc' ? { key: c.key, dir: 'desc' } : { key: c.key, dir: 'asc' })}>
                      {c.header}
                      {active ? (sort!.dir === 'asc' ? <ArrowUp size={14} aria-hidden /> : <ArrowDown size={14} aria-hidden />) : <ChevronsUpDown size={14} aria-hidden />}
                    </button>
                  ) : c.header}
                  {c.help ? <InfoTip label={c.header}>{c.help}</InfoTip> : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={rowKey(row)}
              data-clickable={onRowActivate ? 'true' : undefined}
              tabIndex={onRowActivate ? 0 : undefined}
              onClick={onRowActivate ? () => onRowActivate(row) : undefined}
              onKeyDown={onRowActivate ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowActivate(row); } } : undefined}
            >
              {columns.map((c) => <td key={c.key} data-column={c.header} className={cn(c.align === 'right' && 'sf-right')}><span className="sf-cell-label" aria-hidden="true" data-label={c.header} /><div className="sf-cell-value">{c.render(row)}</div></td>)}
            </tr>
          ))}
        </tbody>
      </Table>
      {footer ? <div className="sf-table-foot">{footer}</div> : null}
    </>
  );
}

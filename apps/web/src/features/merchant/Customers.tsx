import { CustomerBalance } from "./Wallet";
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, Field, Input, Panel, Select, Textarea, useToast, type Chip } from '@storefront/ui';
import type { Customer, Order, ViewFilters } from '../../api';
import { FilterBar } from '../../components/FilterBar';
import { SavedViews } from '../../components/SavedViews';
import { exportTable, majorAmount } from '../../lib/report-csv';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel, QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { addDays, formatDate, formatDateTime, isoDay } from '../../lib/format';

function CustomerSheet({ customer, onClose }: { customer: Customer | 'new'; onClose: () => void }) {
  const { api, workspace, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const existing = customer === 'new' ? null : customer;
  const [f, setF] = useState({ name: existing?.name ?? '', email: existing?.email ?? '', phone: existing?.phone ?? '', taxId: existing?.taxId ?? '', notes: existing?.notes ?? '' });
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const canHistory = can('sales:read') && !!existing && !!workspace.storeId;
  const history = useQuery({ queryKey: ['orders', workspace.storeId, 'customer', existing?.id], enabled: canHistory, queryFn: () => api.listOrders({ storeId: workspace.storeId!, from: isoDay(addDays(new Date(), -365)), to: isoDay(new Date()) }) });
  const mine: Order[] = (history.data ?? []).filter((o) => o.customerId === existing?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const body = { name: f.name.trim(), email: f.email.trim() || undefined, phone: f.phone.trim() || undefined, taxId: f.taxId.trim() || undefined, notes: f.notes.trim() || undefined };
      if (existing) await api.updateCustomer(existing.id, body); else await api.createCustomer(body);
      await qc.invalidateQueries({ queryKey: ['customers'] }); toast.show(existing ? 'Customer updated' : 'Customer added'); onClose();
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog sheet open onClose={onClose} title={existing ? existing.name : 'New customer'} description={existing ? `Customer since ${formatDate(existing.createdAt)}` : undefined} dismissible={!busy}
      footer={adjusting?null:<><Button variant="secondary" onClick={onClose} disabled={busy}>Close</Button><Button loading={busy} disabled={!f.name.trim()} onClick={save}>Save</Button></>}>
      <div className="stack">
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        {existing && <CustomerBalance key={existing.id} id={existing.id} editing={adjusting} setEditing={setAdjusting} />}
        {!adjusting&&<>
        <Field label="Name" required error={error?.fieldErrors.name}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-autofocus /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Tax ID / GSTIN (optional)"><Input value={f.taxId} maxLength={40} onChange={(e) => setF({ ...f, taxId: e.target.value })} /></Field>
        <Field label="Notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {existing ? (
          <section aria-label="Purchase history" className="stack" style={{ gap: 8 }}>
            <h3>Purchase history</h3>
            {!canHistory ? <p className="muted">Your role can't view orders.</p> : history.isPending ? <p className="muted" role="status">Loading…</p> : history.isError ? <ErrorPanel error={history.error} /> : mine.length === 0 ? <p className="muted">No purchases found in this store in the last year.</p> : (
              <ul className="list">{mine.map((o) => <li key={o.id}><div><Link className="link" to={`/orders/${o.id}`}>{o.number}</Link><small style={{ display: 'block' }}>{formatDateTime(o.createdAt)}</small></div><span className="mono">{fmt(o.totalMinor)}</span></li>)}</ul>
            )}
            <small>History shows sales recorded in the selected store.</small>
          </section>
        ) : null}
        </>}
      </div>
    </Dialog>
  );
}

type Segment = 'all' | 'repeat' | 'one' | 'none';
type Contact = 'any' | 'email' | 'phone' | 'neither';
const SEGMENT_LABEL: Record<Exclude<Segment, 'all'>, string> = { repeat: 'Repeat customers (2+ orders)', one: 'Bought once', none: 'No purchases yet' };
const CONTACT_LABEL: Record<Exclude<Contact, 'any'>, string> = { email: 'Has an email', phone: 'Has a phone number', neither: 'No contact details' };

export function Customers() {
  const { api, can } = useSession();
  const { fmt, currency, locale } = useMoney();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [segment, setSegment] = useState<Segment>('all');
  const [contact, setContact] = useState<Contact>('any');
  const [viewName, setViewName] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  const list = useQuery({ queryKey: ['customers', debounced], queryFn: () => api.listCustomers(debounced || undefined) });
  const [sel, setSel] = useState<Customer | 'new' | null>(null);
  const touch = (fn: () => void) => { setViewName(null); fn(); };
  const rows = useMemo(() => (list.data ?? []).filter((c) => {
    const n = c.orderCount ?? 0;
    if (segment === 'repeat' && n < 2) return false;
    if (segment === 'one' && n !== 1) return false;
    if (segment === 'none' && n !== 0) return false;
    if (contact === 'email' && !c.email) return false;
    if (contact === 'phone' && !c.phone) return false;
    if (contact === 'neither' && (c.email || c.phone)) return false;
    return true;
  }), [list.data, segment, contact]);
  const chips: Chip[] = [
    ...(q.trim() ? [{ id: 'q', label: `Search: ${q.trim()}`, onRemove: () => touch(() => setQ('')) }] : []),
    ...(segment !== 'all' ? [{ id: 'segment', label: SEGMENT_LABEL[segment], onRemove: () => touch(() => setSegment('all')) }] : []),
    ...(contact !== 'any' ? [{ id: 'contact', label: CONTACT_LABEL[contact], onRemove: () => touch(() => setContact('any')) }] : []),
  ];
  const apply = (name: string, v: ViewFilters) => { setViewName(name); setQ(String(v.q ?? '')); setSegment((v.segment as Segment) ?? 'all'); setContact((v.contact as Contact) ?? 'any'); };
  const exportCsv = () => exportTable({
    filename: `customers-${new Date().toISOString().slice(0, 10)}.csv`, title: 'Customers', period: chips.length ? chips.map((c) => String(c.label)).join(' · ') : 'All customers',
    header: ['Name', 'Email', 'Phone', 'Tax ID', 'Customer since', 'Orders', ...(can('sales:read') ? [`Lifetime spend (${currency})`] : [])],
    rows: rows.map((c) => [c.name, c.email ?? '', c.phone ?? '', c.taxId ?? '', c.createdAt.slice(0, 10), c.orderCount ?? 0, ...(can('sales:read') ? [majorAmount(c.lifetimeMinor ?? 0, currency, locale)] : [])]),
  });
  return (
    <div className="page">
      <PageHead art="cards" title="Customers" subtitle="People who shop with you." actions={<Button icon={<Plus size={18} aria-hidden />} onClick={() => setSel('new')}>Add customer</Button>} />
      <Panel flush>
        <FilterBar searchLabel="Search" placeholder="Name, email or phone" search={q} onSearch={(v) => touch(() => setQ(v))} chips={chips} onClear={() => touch(() => { setQ(''); setSegment('all'); setContact('any'); })}
          actions={<><SavedViews scope="customers" current={{ q, segment, contact }} active={viewName} hasFilters={chips.length > 0} onApply={apply} /><Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button></>}
          filters={<>
            <Field label="Who" hint="Based on how many orders each customer has."><Select value={segment} onChange={(e) => touch(() => setSegment(e.target.value as Segment))}><option value="all">Everyone</option>{(Object.keys(SEGMENT_LABEL) as Array<keyof typeof SEGMENT_LABEL>).map((k) => <option key={k} value={k}>{SEGMENT_LABEL[k]}</option>)}</Select></Field>
            <Field label="Contact details" hint="Useful for finding people you can reach."><Select value={contact} onChange={(e) => touch(() => setContact(e.target.value as Contact))}><option value="any">Any</option>{(Object.keys(CONTACT_LABEL) as Array<keyof typeof CONTACT_LABEL>).map((k) => <option key={k} value={k}>{CONTACT_LABEL[k]}</option>)}</Select></Field>
          </>} />
        <QueryBoundary query={list} rows={5} label="Loading customers">{() => (
          <DataGrid<Customer> caption="Customers" rows={rows} rowKey={(c) => c.id} onRowActivate={setSel} emptyTitle={chips.length ? 'No customers match these filters' : 'No customers yet'} emptyBody={chips.length ? 'Remove a filter above to see more people.' : 'Add customers to attach them to sales and see their history.'}
            footer={<span>{rows.length} customer{rows.length === 1 ? '' : 's'}</span>}
            columns={[
              { key: 'n', header: 'Name', sortValue: (c) => c.name, render: (c) => <span className="cell-strong">{c.name}</span> },
              { key: 'c', header: 'Contact', render: (c) => <>{c.phone ?? '—'}<span className="cell-sub">{c.email ?? ''}</span></> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (c) => c.orderCount ?? 0, render: (c) => c.orderCount ?? '—' },
              ...(can('sales:read') ? [{ key: 'l', header: 'Lifetime', align: 'right' as const, help: 'Everything this customer has spent with you, before refunds.', sortValue: (c: Customer) => c.lifetimeMinor ?? 0, render: (c: Customer) => (c.lifetimeMinor === undefined ? '—' : fmt(c.lifetimeMinor)) }] : []),
            ]} />
        )}</QueryBoundary>
      </Panel>
      {sel ? <CustomerSheet key={sel === 'new' ? 'new' : sel.id} customer={sel} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

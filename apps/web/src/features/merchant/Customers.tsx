import { CustomerBalance } from "./Wallet";
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, Field, Input, Panel, SearchInput, Textarea, useToast } from '@storefront/ui';
import type { Customer, Order } from '../../api';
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

export function Customers() {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t); }, [q]);
  const list = useQuery({ queryKey: ['customers', debounced], queryFn: () => api.listCustomers(debounced || undefined) });
  const [sel, setSel] = useState<Customer | 'new' | null>(null);
  return (
    <div className="page">
      <PageHead title="Customers" subtitle="People who shop with you." actions={<Button icon={<Plus size={18} aria-hidden />} onClick={() => setSel('new')}>Add customer</Button>} />
      <Panel flush>
        <div className="toolbar"><SearchInput className="grow" icon={<Search size={18} aria-hidden />} aria-label="Search customers" placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <QueryBoundary query={list} rows={5} label="Loading customers">{(rows) => (
          <DataGrid<Customer> caption="Customers" rows={rows} rowKey={(c) => c.id} onRowActivate={setSel} emptyTitle={q ? 'No matching customers' : 'No customers yet'} emptyBody="Add customers to attach them to sales and see their history."
            footer={<span>{rows.length} customer{rows.length === 1 ? '' : 's'}</span>}
            columns={[
              { key: 'n', header: 'Name', sortValue: (c) => c.name, render: (c) => <span className="cell-strong">{c.name}</span> },
              { key: 'c', header: 'Contact', render: (c) => <>{c.phone ?? '—'}<span className="cell-sub">{c.email ?? ''}</span></> },
              { key: 'o', header: 'Orders', align: 'right', sortValue: (c) => c.orderCount ?? 0, render: (c) => c.orderCount ?? '—' },
              ...(can('sales:read') ? [{ key: 'l', header: 'Lifetime', align: 'right' as const, sortValue: (c: Customer) => c.lifetimeMinor ?? 0, render: (c: Customer) => (c.lifetimeMinor === undefined ? '—' : fmt(c.lifetimeMinor)) }] : []),
            ]} />
        )}</QueryBoundary>
      </Panel>
      {sel ? <CustomerSheet key={sel === 'new' ? 'new' : sel.id} customer={sel} onClose={() => setSel(null)} /> : null}
    </div>
  );
}

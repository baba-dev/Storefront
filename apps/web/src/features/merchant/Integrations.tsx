import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, PlugZap, RefreshCw, ShoppingBag, UploadCloud } from 'lucide-react';
import { Banner, Button, DataGrid, EmptyState, Field, Input, Panel, Select, StatusBadge, useToast } from '@storefront/ui';
import type { WooEvent, WooOnlineOrder, WooOrderSync, WooProductSync, WooPushResult } from '../../api';
import { StorefrontApiError } from '../../lib/api';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { ErrorPanel } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';

const OWNERS: Record<string, string> = { storefront: 'Storefront', woocommerce: 'WooCommerce' };

/** Practical next steps for the error codes the Worker returns from WooCommerce calls. */
export function wooHint(error: unknown): string | null {
  if (!(error instanceof StorefrontApiError)) return null;
  switch (error.code) {
    case 'WOO_UNREACHABLE': return 'Storefront could not reach your store. Check that the address is correct, uses https://, is online and does not block our requests (firewall or maintenance mode), then try again.';
    case 'WOO_REJECTED': return 'WooCommerce rejected the API keys. In WooCommerce open Settings → Advanced → REST API, create a new key with Read/Write access, and reconnect with the new key and secret.';
    case 'WOO_SYNC_FAILED': case 'WOO_INVALID_RESPONSE': return 'WooCommerce answered with an error or unexpected data. Wait a minute and retry; if it keeps failing, check the store for plugin conflicts or server errors.';
    case 'FULFILLMENT_STORE_REQUIRED': return 'Pick the physical store whose stock should be reserved and pushed, then reconnect (the fulfillment store is chosen when connecting).';
    default: return null;
  }
}

function ErrorWithHint({ error }: { error: FriendlyError & { hint?: string | null } }) {
  return <Banner tone="danger" title={error.title}>{error.message}{error.hint ? <> {error.hint}</> : null}</Banner>;
}

const stockBadge = (state: string) => {
  const tone = state === 'reserved' ? 'success' : state === 'not_mapped' ? 'warn' : state === 'conflict' || state === 'insufficient' ? 'danger' : 'neutral';
  return <StatusBadge tone={tone}>{state.replace(/_/g, ' ')}</StatusBadge>;
};

export function Integrations() {
  const { api, mode, me, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['woo', 'status'], queryFn: () => api.wooStatus(), retry: false });
  const connected = status.data?.connected === true;
  const events = useQuery({ queryKey: ['woo', 'events'], queryFn: () => api.wooEvents(), enabled: connected, retry: false });
  const orders = useQuery({ queryKey: ['woo', 'orders'], queryFn: () => api.wooOrders(), enabled: connected, retry: false });
  const [f, setF] = useState({ siteUrl: '', consumerKey: '', consumerSecret: '', fulfillmentStoreId: '' });
  const [error, setError] = useState<(FriendlyError & { hint?: string | null }) | null>(null);
  const [productResult, setProductResult] = useState<WooProductSync | null>(null);
  const [orderResult, setOrderResult] = useState<WooOrderSync | null>(null);
  const [pushResult, setPushResult] = useState<WooPushResult | null>(null);
  const [actionError, setActionError] = useState<(FriendlyError & { hint?: string | null }) | null>(null);
  const withHint = (e: unknown) => ({ ...describeError(e), hint: wooHint(e) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['woo'] });
  const canManage = can('integrations:manage');

  const connect = useMutation({
    mutationFn: () => api.wooConnect({ siteUrl: f.siteUrl.trim(), consumerKey: f.consumerKey.trim(), consumerSecret: f.consumerSecret, ...(f.fulfillmentStoreId ? { fulfillmentStoreId: f.fulfillmentStoreId } : {}) }),
    onSuccess: async () => { setF({ siteUrl: '', consumerKey: '', consumerSecret: '', fulfillmentStoreId: '' }); setError(null); toast.show('Connection saved'); await refresh(); },
    onError: (e) => { setError(withHint(e)); setF((s) => ({ ...s, consumerSecret: '' })); }, // never keep the secret in memory after a failed attempt
  });
  const syncProducts = useMutation({
    mutationFn: (page: number) => api.wooSync(page),
    onSuccess: async (r) => { setProductResult(r); setActionError(null); await refresh(); await qc.invalidateQueries({ queryKey: ['products'] }); },
    onError: (e) => setActionError(withHint(e)),
  });
  const syncOrders = useMutation({
    mutationFn: (page: number) => api.wooSyncOrders(page),
    onSuccess: async (r) => { setOrderResult(r); setActionError(null); await refresh(); },
    onError: (e) => setActionError(withHint(e)),
  });
  const push = useMutation({
    mutationFn: () => api.wooPushStock(10),
    onSuccess: (r) => { setPushResult(r); setActionError(null); },
    onError: (e) => setActionError(withHint(e)),
  });
  const s = status.data;
  const urlOk = /^https:\/\/[^\s/]+/.test(f.siteUrl.trim());
  const fulfillmentName = me?.stores.find((x) => x.id === s?.fulfillmentStoreId)?.name;

  return (
    <div className="page">
      <PageHead title="WooCommerce" subtitle="Optionally keep an existing WooCommerce store in step with Storefront." />
      {mode === 'demo' ? <Banner tone="demo" title="Demo only.">This sandbox simulates the connection screens; no real WooCommerce store is contacted.</Banner> : null}
      {status.isPending ? <Panel><div className="sf-skeleton" style={{ height: 80 }} /></Panel> : status.isError ? <ErrorPanel error={status.error} onRetry={() => void status.refetch()} /> : (
        <>
          <Panel title="Connection" description="Status is reported by the server — nothing here is assumed." actions={<StatusBadge tone={connected ? 'success' : 'neutral'}>{connected ? 'Connected' : 'Not connected'}</StatusBadge>}>
            {connected ? (
              <div className="stack">
                <ul className="list">
                  <li><span>Store</span><strong>{s?.siteUrl}</strong></li>
                  <li><span>Fulfillment store</span><span>{fulfillmentName ?? (s?.fulfillmentStoreId ? 'Selected' : 'Not set')}</span></li>
                  <li><span>Last product sync</span><span>{s?.lastSyncAt ? formatDateTime(s.lastSyncAt) : 'Not yet'}</span></li>
                  <li><span>Pending webhook events</span><span>{s?.pendingOutbox ?? '—'}</span></li>
                </ul>
                {s?.lastError ? <Banner tone="danger" title="Last sync failed.">{s.lastError} {wooHint(new StorefrontApiError('WOO_SYNC_FAILED', '', 503))}</Banner> : null}
                {!s?.fulfillmentStoreId ? <Banner tone="warn" title="No fulfillment store.">Online orders can be imported, but their stock is not reserved and stock cannot be pushed to WooCommerce until a physical store is chosen. Reconnect and pick one.</Banner> : null}
                {actionError ? <ErrorWithHint error={actionError} /> : null}
                {canManage ? (
                  <div className="row">
                    <Button icon={<RefreshCw size={18} aria-hidden />} loading={syncProducts.isPending} onClick={() => syncProducts.mutate(1)}>Sync products</Button>
                    <Button variant="secondary" icon={<ShoppingBag size={18} aria-hidden />} loading={syncOrders.isPending} onClick={() => syncOrders.mutate(1)}>Import orders</Button>
                    <Button variant="secondary" icon={<UploadCloud size={18} aria-hidden />} loading={push.isPending} disabled={!s?.fulfillmentStoreId} onClick={() => push.mutate()}>Push stock to WooCommerce</Button>
                  </div>
                ) : <Banner tone="info">Your role can view this integration but not run syncs.</Banner>}
                {productResult ? (
                  <Banner tone="success" title="Product sync finished." role="status" actions={productResult.nextPage ? <Button size="sm" variant="secondary" loading={syncProducts.isPending} onClick={() => syncProducts.mutate(productResult.nextPage!)}>Continue with page {productResult.nextPage}</Button> : undefined}>
                    {productResult.created} created, {productResult.updated} updated, {productResult.skipped} skipped (page {productResult.page}).{productResult.warnings.length ? ` ${productResult.warnings.join(' ')}` : ''}{productResult.stockPolicy ? ` ${productResult.stockPolicy}` : ''}
                  </Banner>
                ) : null}
                {orderResult ? (
                  <Banner tone={orderResult.conflicts || orderResult.unmapped ? 'warn' : 'success'} title="Order import finished." role="status" actions={orderResult.nextPage ? <Button size="sm" variant="secondary" loading={syncOrders.isPending} onClick={() => syncOrders.mutate(orderResult.nextPage!)}>Continue with page {orderResult.nextPage}</Button> : undefined}>
                    {orderResult.imported} imported, {orderResult.existing} already imported, {orderResult.conflicts} conflicts, {orderResult.unmapped} with unmapped products.{orderResult.warnings.length ? ` ${orderResult.warnings.join(' ')}` : ''}
                  </Banner>
                ) : null}
                {pushResult ? (
                  <Banner tone={pushResult.failed.length ? 'warn' : 'success'} title="Stock push finished." role="status">
                    {pushResult.pushed} of {pushResult.attempted} products updated. {OWNERS[pushResult.sourceOfTruth] ?? pushResult.sourceOfTruth} remains the source of truth for physical stock.{pushResult.failed.length ? ` ${pushResult.failed.length} failed (WooCommerce product ids: ${pushResult.failed.join(', ')}). Retry after checking those products in WooCommerce.` : ''}
                  </Banner>
                ) : null}
              </div>
            ) : (
              <form className="stack" onSubmit={(e) => { e.preventDefault(); connect.mutate(); }} autoComplete="off">
                <ol className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}><li>In WooCommerce, open Settings → Advanced → REST API and create a key with <strong>Read/Write</strong> access.</li><li>Paste the site address and the two keys below. The secret is sent once and stored encrypted on the server.</li></ol>
                {error ? <ErrorWithHint error={error} /> : null}
                <Field label="Store URL" hint="Must start with https://" error={f.siteUrl && !urlOk ? 'Enter a full https:// address' : error?.fieldErrors.siteUrl} required><Input type="url" inputMode="url" value={f.siteUrl} onChange={(e) => setF({ ...f, siteUrl: e.target.value })} placeholder="https://shop.example.com" /></Field>
                <div className="sf-form-grid"><Field label="Consumer key" required><Input value={f.consumerKey} onChange={(e) => setF({ ...f, consumerKey: e.target.value })} autoComplete="off" spellCheck={false} /></Field>
                  <Field label="Consumer secret" required><Input type="password" value={f.consumerSecret} onChange={(e) => setF({ ...f, consumerSecret: e.target.value })} autoComplete="new-password" spellCheck={false} /></Field></div>
                <Field label="Fulfillment store (optional)" hint="Online orders reserve stock from this store and stock pushes use it. You can't change it later without reconnecting."><Select value={f.fulfillmentStoreId} onChange={(e) => setF({ ...f, fulfillmentStoreId: e.target.value })}><option value="">None for now</option>{(me?.stores ?? []).map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}</Select></Field>
                <Button type="submit" icon={<PlugZap size={18} aria-hidden />} loading={connect.isPending} disabled={!urlOk || !f.consumerKey || !f.consumerSecret || !canManage}>Connect store</Button>
              </form>
            )}
          </Panel>
          <Panel title="Who owns what" description="Field ownership prevents WooCommerce and Storefront overwriting each other.">
            {s?.fieldOwnership ? <ul className="list">{([['catalog', 'Catalog (products, names)'], ['stock', 'Physical stock']] as const).map(([k, label]) => <li key={k}><span>{label}</span><StatusBadge tone="info">{s.fieldOwnership?.[k] ? OWNERS[s.fieldOwnership[k]!] : 'Not reported'}</StatusBadge></li>)}</ul> : <p className="muted">Ownership rules are shown once a store is connected and the server reports them. They are fixed by the server and can't be edited here.</p>}
          </Panel>
          {connected ? (
            <>
              <Panel title="Online orders" description="Imported from WooCommerce into a separate ledger — they never create cashier receipts or POS sales." flush>
                {orders.isError ? <div style={{ padding: 16 }}><ErrorPanel error={orders.error} onRetry={() => void orders.refetch()} /></div> : (
                  <DataGrid<WooOnlineOrder> caption="Online orders" rows={orders.data} loading={orders.isPending} rowKey={(o) => o.id} emptyTitle="No online orders yet" emptyBody="Choose Import orders to pull recent orders from WooCommerce."
                    columns={[
                      { key: 'n', header: 'Woo order', sortValue: (o) => o.externalOrderId, render: (o) => <span className="cell-strong">#{o.externalOrderId}</span> },
                      { key: 's', header: 'Status', render: (o) => <StatusBadge>{o.status}</StatusBadge> },
                      { key: 'k', header: 'Stock', render: (o) => stockBadge(o.stockState) },
                      { key: 'w', header: 'Imported', sortValue: (o) => o.createdAt, render: (o) => formatDateTime(o.createdAt) },
                      { key: 't', header: 'Total', align: 'right', sortValue: (o) => o.totalMinor, render: (o) => fmt(o.totalMinor) },
                    ]} />
                )}
              </Panel>
              <Panel title="Sync activity" description="Recent webhook and sync events, with retries." flush>
                {events.isError ? <div style={{ padding: 16 }}><ErrorPanel error={events.error} onRetry={() => void events.refetch()} /></div> : (
                  <DataGrid<WooEvent> caption="Sync events" rows={events.data} loading={events.isPending} rowKey={(e) => e.id} emptyTitle="No events yet" emptyBody="Events appear after the first sync or webhook." columns={[
                    { key: 'a', header: 'When', render: (e) => formatDateTime(e.at) }, { key: 't', header: 'Event', render: (e) => e.type },
                    { key: 's', header: 'Status', render: (e) => <StatusBadge tone={e.status === 'ok' ? 'success' : e.status === 'retrying' ? 'warn' : 'danger'}>{e.status}</StatusBadge> },
                    { key: 'm', header: 'Details', render: (e) => e.message ?? '—' }, { key: 'n', header: 'Attempts', align: 'right', render: (e) => e.attempts ?? '—' },
                  ]} />
                )}
              </Panel>
            </>
          ) : <EmptyState icon={PackageCheck} title="Optional integration">Storefront works fully on its own. Connect WooCommerce only if you also sell online.</EmptyState>}
        </>
      )}
    </div>
  );
}

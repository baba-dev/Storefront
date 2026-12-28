import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PlugZap, RefreshCw } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, EmptyState, Field, Input, Panel, StatusBadge, useToast } from '@storefront/ui';
import type { WooEvent } from '../../api';
import { useSession } from '../../state/session';
import { PageHead } from '../../components/PageHead';
import { Woo2Workspace } from './Woo2Workspace';
import { woo2Api,type Woo2ConnectReceipt } from '../../api/live';
import { ErrorPanel } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';

const OWNERS: Record<string, string> = { storefront: 'Storefront', woocommerce: 'WooCommerce' };

export function Integrations() {
  const { api, mode } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ['woo', 'status'], queryFn: () => api.wooStatus(), retry: false });
  const events = useQuery({ queryKey: ['woo', 'events'], queryFn: () => api.wooEvents(), enabled: status.data?.connected === true, retry: false });
  const [f, setF] = useState({ siteUrl: '', consumerKey: '', consumerSecret: '' });
  const [error, setError] = useState<FriendlyError | null>(null);
  const [webhookSetup,setWebhookSetup]=useState<Woo2ConnectReceipt|null>(null);
  const connect = useMutation({
    mutationFn: async () => {
      const body={siteUrl:f.siteUrl.trim(),consumerKey:f.consumerKey.trim(),consumerSecret:f.consumerSecret};
      if(mode==='demo'){await api.wooConnect(body);return null;}
      return woo2Api.connectDetailed(body);
    },
    onSuccess: async (setup) => {
      // Secret stays only in React memory during this one-time setup dialog.
      setWebhookSetup(setup);setF({ siteUrl: '', consumerKey: '', consumerSecret: '' });
      setError(null);toast.show('Connection saved; configure the webhook before activation');
      await qc.invalidateQueries({ queryKey: ['woo'] });
    },
    onError: (e) => { setError(describeError(e)); setF((s) => ({ ...s, consumerSecret: '' })); }, // never keep the secret in memory after a failed attempt
  });
  const sync = useMutation({
    mutationFn: () => api.wooSync(),
    onSuccess: async () => { toast.show('Sync requested'); await qc.invalidateQueries({ queryKey: ['woo'] }); },
    onError: (e) => toast.show(describeError(e).message, 'danger'),
  });
  const s = status.data;
  const urlOk = /^https:\/\/[^\s/]+/.test(f.siteUrl.trim());

  return (
    <div className="page">
      <PageHead art="links" title="WooCommerce" subtitle="Optionally keep an existing WooCommerce store in step with Storefront." />
      {mode === 'demo' ? <Banner tone="demo" title="Demo only.">This sandbox simulates the connection screens; no real WooCommerce store is contacted.</Banner> : null}
      <Dialog open={webhookSetup!==null} onClose={()=>setWebhookSetup(null)}
        title="Finish WooCommerce webhook setup"
        footer={<Button onClick={()=>setWebhookSetup(null)}>I saved the webhook secret</Button>}>
        <div className="stack">
          <Banner tone="warn" title="Copy this secret now">
            WooCommerce webhooks must be configured manually under WooCommerce → Settings → Advanced → Webhooks.
            This signing secret is only shown once. The connection will remain paused until mappings are approved.
          </Banner>
          <Field label="Delivery URL">
            <Input readOnly value={webhookSetup?.webhookEndpoint??''} />
          </Field>
          <Field label="Webhook signing secret">
            <Input readOnly value={webhookSetup?.webhookSecret??''} />
          </Field>
          <p className="muted">Create product created/updated/deleted and order created/updated/deleted webhooks with JSON delivery and this secret.
           Do not share the secret or place it in browser storage.</p>
        </div>
      </Dialog>
      {status.isPending ? <Panel><div className="sf-skeleton" style={{ height: 80 }} /></Panel> : status.isError ? <ErrorPanel error={status.error} onRetry={() => void status.refetch()} /> : (
        <>
          <Panel title="Connection" description="Status is reported by the server — nothing here is assumed." actions={<StatusBadge tone={s?.connected ? 'success' : 'neutral'}>{s?.connected ? 'Connected' : 'Not connected'}</StatusBadge>}>
            {s?.connected ? (
              <div className="stack">
                <ul className="list"><li><span>Store</span><strong>{s.siteUrl}</strong></li><li><span>Last sync</span><span>{s.lastSyncAt ? formatDateTime(s.lastSyncAt) : 'Not yet'}</span></li><li><span>Pending outbox</span><span>{s.pendingOutbox ?? '—'}</span></li></ul>
                {s.lastError ? <Banner tone="danger" title="Last sync failed.">{s.lastError} Check that the API keys are still valid in WooCommerce (Settings → Advanced → REST API), then reconnect below.</Banner> : null}
                <div className="row"><Button icon={<RefreshCw size={18} aria-hidden />} loading={sync.isPending} onClick={() => sync.mutate()}>Sync now</Button></div>
              </div>
            ) : (
              <form className="stack" onSubmit={(e) => { e.preventDefault(); connect.mutate(); }} autoComplete="off">
                <ol className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}><li>In WooCommerce, open Settings → Advanced → REST API and create a key with <strong>Read/Write</strong> access.</li><li>Paste the site address and the two keys below. The secret is sent once and stored encrypted on the server.</li></ol>
                {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
                <Field label="Store URL" hint="Must start with https://" error={f.siteUrl && !urlOk ? 'Enter a full https:// address' : error?.fieldErrors.siteUrl} required><Input type="url" inputMode="url" value={f.siteUrl} onChange={(e) => setF({ ...f, siteUrl: e.target.value })} placeholder="https://shop.example.com" /></Field>
                <div className="sf-form-grid"><Field label="Consumer key" required><Input value={f.consumerKey} onChange={(e) => setF({ ...f, consumerKey: e.target.value })} autoComplete="off" spellCheck={false} /></Field>
                  <Field label="Consumer secret" required><Input type="password" value={f.consumerSecret} onChange={(e) => setF({ ...f, consumerSecret: e.target.value })} autoComplete="new-password" spellCheck={false} /></Field></div>
                <Button type="submit" icon={<PlugZap size={18} aria-hidden />} loading={connect.isPending} disabled={!urlOk || !f.consumerKey || !f.consumerSecret}>Connect store</Button>
              </form>
            )}
          </Panel>
          <Panel title="Who owns what" description="Field ownership prevents WooCommerce and Storefront overwriting each other.">
            {s?.fieldOwnership ? <ul className="list">{(['catalog', 'price', 'stock'] as const).map((k) => <li key={k}><span style={{ textTransform: 'capitalize' }}>{k}</span><StatusBadge tone="info">{s.fieldOwnership?.[k] ? OWNERS[s.fieldOwnership[k]!] : 'Not reported'}</StatusBadge></li>)}</ul> : <p className="muted">Ownership rules are shown once a store is connected and the server reports them. Changing them requires the integrations settings API.</p>}
          </Panel>
          {s?.connected ? <Woo2Workspace status={s}/> : null}
          {s?.connected ? (
            <Panel title="Sync activity" description="Recent webhook and sync events, with retries." flush>
              {events.isError ? <div style={{ padding: 16 }}><ErrorPanel error={events.error} onRetry={() => void events.refetch()} /></div> : (
                <DataGrid<WooEvent> caption="Sync events" rows={events.data} loading={events.isPending} rowKey={(e) => e.id} emptyTitle="No events yet" emptyBody="Events appear after the first sync or webhook." columns={[
                  { key: 'a', header: 'When', render: (e) => formatDateTime(e.at) }, { key: 't', header: 'Event', render: (e) => e.type },
                  { key: 's', header: 'Status', render: (e) => <StatusBadge tone={e.status === 'ok' ? 'success' : e.status === 'retrying' ? 'warn' : 'danger'}>{e.status}</StatusBadge> },
                  { key: 'm', header: 'Details', render: (e) => e.message ?? '—' }, { key: 'n', header: 'Attempts', align: 'right', render: (e) => e.attempts ?? '—' },
                ]} />
              )}
            </Panel>
          ) : <EmptyState icon={PlugZap} title="Optional integration">Storefront works fully on its own. Connect WooCommerce only if you also sell online.</EmptyState>}
        </>
      )}
    </div>
  );
}

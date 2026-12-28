import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Mail, Plus, Trash2 } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, EmptyState, Field, Input, Panel, Select, StatusBadge, Switch, useToast } from '@storefront/ui';
import { useSession } from '../../../state/session';
import { QueryBoundary } from '../../../components/QueryBoundary';
import { describeError } from '../../../lib/errors';
import type { ReportSchedule } from '../../../api';
import { TabHead, type ReportCtx } from './shared';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;
const describe = (s: ReportSchedule) => (s.frequency === 'daily' ? `Every day at ${hourLabel(s.sendHour)}, covering yesterday` : s.frequency === 'weekly' ? `Every ${DAYS[s.weekday ?? 1]} at ${hourLabel(s.sendHour)}, covering the previous 7 days` : `On the 1st of each month at ${hourLabel(s.sendHour)}, covering last month`);

export function ScheduledTab({ ctx }: { ctx: ReportCtx }) {
  const { api, can, me, workspace, mode } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const allowed = can('members:manage');
  const key = ['report-schedules', mode];
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: me?.user?.email ?? '', frequency: 'weekly' as ReportSchedule['frequency'], weekday: '1', hour: '7', allStores: false });
  const query = useQuery({ queryKey: key, enabled: allowed, queryFn: () => api.listReportSchedules() });
  const create = useMutation({
    mutationFn: () => api.createReportSchedule({ recipientEmail: f.email.trim(), frequency: f.frequency, weekday: f.frequency === 'weekly' ? Number(f.weekday) : undefined, sendHour: Number(f.hour), storeId: f.allStores ? undefined : workspace.storeId ?? undefined }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: key }); toast.show('Report scheduled'); setOpen(false); },
  });
  const toggle = useMutation({ mutationFn: (v: { id: string; enabled: boolean }) => api.setReportScheduleEnabled(v.id, v.enabled), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteReportSchedule(id), onSuccess: async () => { await qc.invalidateQueries({ queryKey: key }); toast.show('Schedule deleted'); } });
  const err = create.error ? describeError(create.error) : null;

  if (!allowed) return (
    <div className="tab-stack"><TabHead title="Emailed reports" /><Panel><EmptyState title="Owners and managers set this up" icon={Mail}>Ask an owner or manager to schedule a report email for you.</EmptyState></Panel></div>
  );
  return (
    <div className="tab-stack">
      <TabHead title="Emailed reports" help="A plain-text summary of sales, profit, refunds and top sellers is emailed on the schedule you choose. Times follow the store's own time zone. If email delivery fails the system tries again a few times, then waits for the next period."
        description="Get the numbers in your inbox without opening the app."
        actions={<Button icon={<Plus size={18} aria-hidden />} onClick={() => { create.reset(); setOpen(true); }}>New schedule</Button>} />
      {mode === 'demo' ? <Banner tone="info" title="Demo mode">Schedules are saved in this browser session only. No email is sent in demo mode.</Banner> : null}
      <Panel flush>
        <QueryBoundary query={query} rows={3}>{(rows) => rows.length === 0 ? (
          <EmptyState title="No emailed reports yet" icon={CalendarClock} actions={<Button onClick={() => setOpen(true)}>Schedule your first report</Button>}>A weekly summary on Monday morning is a good place to start.</EmptyState>
        ) : (
          <DataGrid<ReportSchedule> caption="Scheduled reports" rows={rows} rowKey={(r) => r.id}
            columns={[
              { key: 'r', header: 'Sent to', render: (r) => <><span className="cell-strong">{r.recipientEmail}</span><span className="cell-sub">{r.storeName ?? 'All stores'}</span></> },
              { key: 'w', header: 'When', render: (r) => describe(r) },
              { key: 'l', header: 'Last sent', help: 'Shows when the last email went out, and whether it worked.', render: (r) => (r.lastRunAt ? <><span>{new Date(r.lastRunAt * 1000).toLocaleString(ctx.locale, { dateStyle: 'medium', timeStyle: 'short' })}</span><span className="cell-sub">{r.lastStatus === 'sent' ? <StatusBadge tone="success">Sent</StatusBadge> : <StatusBadge tone="warn">{r.lastStatus ?? 'Pending'}</StatusBadge>}</span></> : <span className="muted">Not yet</span>) },
              { key: 'e', header: 'On', align: 'right', render: (r) => <Switch label={<span className="sf-sr-only">Send {r.recipientEmail}</span>} checked={r.enabled} onChange={(e) => toggle.mutate({ id: r.id, enabled: e.target.checked })} /> },
              { key: 'd', header: '', align: 'right', render: (r) => <Button variant="danger-quiet" size="sm" icon={<Trash2 size={16} aria-hidden />} aria-label={`Delete schedule for ${r.recipientEmail}`} onClick={() => remove.mutate(r.id)} /> },
            ]} />
        )}</QueryBoundary>
      </Panel>
      <Dialog open={open} onClose={() => setOpen(false)} title="Schedule an emailed report" description="Reports are plain text and arrive from your store's email address."
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} disabled={!f.email.trim()} onClick={() => create.mutate()}>Schedule</Button></>}>
        <div className="stack">
          {err ? <Banner tone="danger" title={err.title}>{err.message}</Banner> : null}
          <Field label="Send to" required error={err?.fieldErrors.recipientEmail}><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-autofocus /></Field>
          <Field label="How often"><Select value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value as ReportSchedule['frequency'] })}><option value="daily">Daily · yesterday's numbers</option><option value="weekly">Weekly · the previous 7 days</option><option value="monthly">Monthly · last calendar month</option></Select></Field>
          {f.frequency === 'weekly' ? <Field label="Day of the week"><Select value={f.weekday} onChange={(e) => setF({ ...f, weekday: e.target.value })}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select></Field> : null}
          <Field label="Time of day" hint="In the store's local time."><Select value={f.hour} onChange={(e) => setF({ ...f, hour: e.target.value })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select></Field>
          <Switch label={`Include every store (otherwise only ${ctx.storeName || 'this store'})`} checked={f.allStores} onChange={(e) => setF({ ...f, allStores: e.target.checked })} />
        </div>
      </Dialog>
    </div>
  );
}

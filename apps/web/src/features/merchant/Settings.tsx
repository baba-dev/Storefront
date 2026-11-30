import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, Moon, Plus, Sun } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, EmptyState, Field, Input, Panel, Select, StatusBadge, Switch, Tabs, Textarea, useToast } from '@storefront/ui';
import { roles, type StorefrontRole } from '@storefront/domain';
import type { Organization, Receipt, Register, Store, TeamMember } from '../../api';
import { loadDemoControls } from '../../api';
import { useSession } from '../../state/session';
import { usePrefs, type ThemePref } from '../../state/prefs';
import { PageHead } from '../../components/PageHead';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { minorDigits, parseMajor } from '../../lib/money';
import { purgeOfflineAccount } from '../../lib/offline-db';
import { ReceiptView } from '../register/Receipt';

const ROLE_LABEL: Record<StorefrontRole, string> = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', inventory: 'Inventory clerk' };

function useOrgSave() {
  const { api, refresh } = useSession();
  const toast = useToast();
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (patch: Partial<Organization>) => {
    setBusy(true); setError(null);
    try { await api.updateOrganization(patch); await refresh(); toast.show('Settings saved'); } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return { save, busy, error };
}

function Business() {
  const { me } = useSession();
  const org = me!.organization!;
  const { save, busy, error } = useOrgSave();
  const [name, setName] = useState(org.name);
  return (
    <Panel title="Business" description="Your merchant identity.">
      <div className="stack" style={{ maxWidth: 520 }}>
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label="Business name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Currency" hint="Currency is fixed once you start selling, so past sales stay correct."><Input value={org.currency} disabled /></Field>
        <Field label="Locale"><Input value={org.locale} disabled /></Field>
        <div><Button loading={busy} disabled={!name.trim() || name === org.name} onClick={() => void save({ name: name.trim() })}>Save</Button></div>
      </div>
    </Panel>
  );
}

function Tax() {
  const { me } = useSession();
  const org = me!.organization!;
  const { save, busy, error } = useOrgSave();
  const digits = minorDigits(org.currency, org.locale);
  const [pct, setPct] = useState(String((org.defaultTaxRateBps ?? 0) / 100));
  const [inclusive, setInclusive] = useState(org.taxInclusive ?? false);
  const [step, setStep] = useState(org.cashRoundingMinor ? String(org.cashRoundingMinor / 10 ** digits) : '');
  const bps = Math.round(Number(pct) * 100);
  const stepMinor = step.trim() === '' ? 0 : parseMajor(step, org.currency, org.locale);
  const valid = Number.isFinite(bps) && bps >= 0 && bps <= 10000 && stepMinor !== null;
  return (
    <Panel title="Tax & cash rounding" description="The server applies these rules to every sale. The register only shows estimates.">
      <div className="stack" style={{ maxWidth: 520 }}>
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label="Default tax rate (%)" error={!valid && !Number.isFinite(bps) ? 'Enter a number' : undefined}><Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} /></Field>
        <Switch checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} label="Prices already include tax" />
        <Field label={`Cash rounding step (${org.currency})`} hint="Optional. For example 0.05 rounds cash totals to the nearest nickel. Leave blank for none." error={stepMinor === null ? 'Enter a valid amount' : undefined}><Input inputMode="decimal" value={step} onChange={(e) => setStep(e.target.value)} /></Field>
        <div><Button loading={busy} disabled={!valid} onClick={() => void save({ defaultTaxRateBps: bps, taxInclusive: inclusive, cashRoundingMinor: stepMinor ?? 0 })}>Save</Button></div>
      </div>
    </Panel>
  );
}

function ReceiptSettings() {
  const { me, mode } = useSession();
  const org = me!.organization!;
  const { save, busy, error } = useOrgSave();
  const [header, setHeader] = useState(org.receiptHeader ?? '');
  const [footer, setFooter] = useState(org.receiptFooter ?? '');
  const sample: Receipt = {
    order: { id: 'sample', number: 'SAMPLE-0001', storeId: '', createdAt: new Date().toISOString(), status: 'completed', currency: org.currency, subtotalMinor: 100000, discountMinor: 0, taxMinor: 18000, totalMinor: 118000, lines: [{ id: '1', variantId: '1', name: 'Sample item', sku: 'S-1', quantity: 1, unitPriceMinor: 100000, discountMinor: 0, taxMinor: 18000, totalMinor: 118000 }], payments: [{ id: 'p', method: 'cash', amountMinor: 120000, changeMinor: 2000 }] },
    store: { name: me?.stores[0]?.name ?? 'Your store', address: me?.stores[0] && 'address' in me.stores[0] ? me.stores[0].address : undefined },
    organization: { name: org.name, receiptHeader: header || undefined, receiptFooter: footer || undefined }, printedAt: new Date().toISOString(),
  };
  return (
    <div className="grid-2">
      <Panel title="Receipt template" description="Shown on every printed or shared receipt.">
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Header" hint="Defaults to your business name."><Input value={header} onChange={(e) => setHeader(e.target.value)} /></Field>
          <Field label="Footer"><Textarea value={footer} onChange={(e) => setFooter(e.target.value)} placeholder="Thank you for shopping with us" /></Field>
          <div><Button loading={busy} onClick={() => void save({ receiptHeader: header.trim(), receiptFooter: footer.trim() })}>Save template</Button></div>
        </div>
      </Panel>
      <Panel title="Preview" description="Sample data"><ReceiptView receipt={sample} paper="thermal" demo={mode === 'demo'} /></Panel>
    </div>
  );
}

function Stores() {
  const { api, refresh, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api.listStores() });
  const registers = useQuery({ queryKey: ['registers'], queryFn: () => api.listRegisters() });
  const [dlg, setDlg] = useState<'store' | 'register' | null>(null);
  const [name, setName] = useState(''); const [address, setAddress] = useState(''); const [storeId, setStoreId] = useState('');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (dlg === 'store') await api.createStore({ name: name.trim(), address: address.trim() || undefined }); else await api.createRegister({ storeId, name: name.trim() });
      await Promise.all([qc.invalidateQueries({ queryKey: ['stores'] }), qc.invalidateQueries({ queryKey: ['registers'] }), refresh()]);
      toast.show(dlg === 'store' ? 'Store created' : 'Register created'); setDlg(null); setName(''); setAddress('');
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <Panel title="Stores" flush actions={can('members:manage') ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setDlg('store'); setError(null); }}>Add store</Button> : undefined}>
        <QueryBoundary query={stores}>{(rows) => <DataGrid<Store> caption="Stores" rows={rows} rowKey={(s) => s.id} emptyTitle="No stores" columns={[{ key: 'n', header: 'Name', render: (s) => <span className="cell-strong">{s.name}</span> }, { key: 'a', header: 'Address', render: (s) => s.address ?? '—' }, { key: 's', header: 'Status', render: (s) => <StatusBadge tone={s.active ? 'success' : 'neutral'}>{s.active ? 'Active' : 'Inactive'}</StatusBadge> }]} />}</QueryBoundary>
      </Panel>
      <Panel title="Registers" flush actions={can('members:manage') ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setDlg('register'); setStoreId(stores.data?.[0]?.id ?? ''); setError(null); }}>Add register</Button> : undefined}>
        <QueryBoundary query={registers}>{(rows) => <DataGrid<Register> caption="Registers" rows={rows} rowKey={(r) => r.id} emptyTitle="No registers" columns={[{ key: 'n', header: 'Name', render: (r) => <span className="cell-strong">{r.name}</span> }, { key: 's', header: 'Store', render: (r) => stores.data?.find((s) => s.id === r.storeId)?.name ?? '—' }, { key: 'a', header: 'Status', render: (r) => <StatusBadge tone={r.active ? 'success' : 'neutral'}>{r.active ? 'Active' : 'Inactive'}</StatusBadge> }]} />}</QueryBoundary>
      </Panel>
      <Dialog open={dlg !== null} onClose={() => setDlg(null)} title={dlg === 'store' ? 'Add store' : 'Add register'} dismissible={!busy}
        footer={<><Button variant="secondary" onClick={() => setDlg(null)} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!name.trim() || (dlg === 'register' && !storeId)} onClick={submit}>Create</Button></>}>
        <div className="stack">{error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus /></Field>
          {dlg === 'store' ? <Field label="Address"><Textarea value={address} onChange={(e) => setAddress(e.target.value)} style={{ minHeight: 72 }} /></Field> : <Field label="Store"><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{(stores.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
        </div>
      </Dialog>
    </div>
  );
}

function Team() {
  const { api, me } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const team = useQuery({ queryKey: ['team'], queryFn: () => api.listTeam() });
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState(''); const [role, setRole] = useState<StorefrontRole>('cashier');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const invite = async () => {
    setBusy(true); setError(null);
    try { await api.inviteMember({ email: email.trim(), role, storeIds: me!.stores.map((s) => s.id) }); await qc.invalidateQueries({ queryKey: ['team'] }); toast.show('Invitation sent'); setInviting(false); setEmail(''); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const change = async (m: TeamMember, patch: Partial<Pick<TeamMember, 'role' | 'status'>>) => {
    try { await api.updateMember(m.id, patch); await qc.invalidateQueries({ queryKey: ['team'] }); toast.show('Team updated'); } catch (e) { toast.show(describeError(e).message, 'danger'); }
  };
  return (
    <Panel title="Team" description="Roles control what each person can do. The server enforces them on every request." flush actions={<Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setInviting(true); setError(null); }}>Invite</Button>}>
      <QueryBoundary query={team}>{(rows) => (
        <DataGrid<TeamMember> caption="Team members" rows={rows} rowKey={(m) => m.id} emptyTitle="Just you so far" columns={[
          { key: 'n', header: 'Person', sortValue: (m) => m.name, render: (m) => <><span className="cell-strong">{m.name}</span><span className="cell-sub">{m.email}</span></> },
          { key: 'r', header: 'Role', render: (m) => m.role === 'owner' ? <StatusBadge tone="info">Owner</StatusBadge> : <Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => void change(m, { role: e.target.value as StorefrontRole })} style={{ width: 'auto' }}>{roles.filter((r) => r !== 'owner').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select> },
          { key: 's', header: 'Status', render: (m) => <StatusBadge tone={m.status === 'active' ? 'success' : m.status === 'invited' ? 'warn' : 'neutral'}>{m.status}</StatusBadge> },
          { key: 'a', header: 'Actions', align: 'right', render: (m) => m.role === 'owner' ? null : <Button size="sm" variant="secondary" onClick={() => void change(m, { status: m.status === 'disabled' ? 'active' : 'disabled' })}>{m.status === 'disabled' ? 'Re-enable' : 'Disable'}</Button> },
        ]} />
      )}</QueryBoundary>
      <Dialog open={inviting} onClose={() => setInviting(false)} title="Invite a team member" dismissible={!busy} footer={<><Button variant="secondary" onClick={() => setInviting(false)} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!email.includes('@')} onClick={invite}>Send invitation</Button></>}>
        <div className="stack">{error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Email" required><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus /></Field>
          <Field label="Role" hint="Cashiers can sell; managers also handle returns, reports and settings."><Select value={role} onChange={(e) => setRole(e.target.value as StorefrontRole)}>{roles.filter((r) => r !== 'owner').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
        </div>
      </Dialog>
    </Panel>
  );
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const tone = used >= limit ? 'danger' : pct >= 80 ? 'warn' : 'success';
  return (
    <li style={{ display: 'block' }}>
      <div className="row-between"><span>{label}</span><span className="mono"><strong>{used}</strong> of {limit} <StatusBadge tone={tone}>{used >= limit ? 'At limit' : pct >= 80 ? 'Almost full' : 'OK'}</StatusBadge></span></div>
      <div className="hbar" role="progressbar" aria-label={`${label} used`} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} style={{ marginTop: 8 }}><span style={{ width: `${pct}%`, background: tone === 'danger' ? 'var(--danger)' : tone === 'warn' ? 'var(--warn)' : undefined }} /></div>
    </li>
  );
}

function PlanTab() {
  const { api, can } = useSession();
  const plan = useQuery({ queryKey: ['plan'], queryFn: () => api.getPlan(), enabled: can('billing:manage'), retry: false });
  if (!can('billing:manage')) return <Panel title="Plan & billing"><Banner tone="info" title="Only the account owner can view billing.">Ask the owner if you need to know your plan limits.</Banner></Panel>;
  return (
    <Panel title="Plan & billing" description="Your plan's limits and current usage.">
      <QueryBoundary query={plan} rows={3}>{(p) => (
        <div className="stack">
          <div className="row"><StatusBadge tone="info">{p.plan[0]!.toUpperCase() + p.plan.slice(1)} plan</StatusBadge></div>
          <ul className="list" aria-label="Plan usage">
            <Meter label="Stores" used={p.usage.stores} limit={p.limits.stores} />
            <Meter label="Registers" used={p.usage.registers} limit={p.limits.registers} />
            <Meter label="Products" used={p.usage.products} limit={p.limits.products} />
          </ul>
          {Object.entries(p.usage).some(([k, v]) => v >= p.limits[k as keyof typeof p.limits]) ? <Banner tone="warn" title="You've reached a plan limit.">Creating more of that item is blocked until your plan allows it.</Banner> : null}
          <Banner tone="info" title="Payments aren't connected yet.">{p.providerConnected ? 'A billing provider is connected.' : 'Plan changes are made by Storefront support for now. No payment details are collected here.'}</Banner>
        </div>
      )}</QueryBoundary>
    </Panel>
  );
}

function Appearance() {
  const { theme, setTheme, scannerMode, setScannerMode } = usePrefs();
  const { accountId, mode } = useSession();
  const toast = useToast();
  const opts: { id: ThemePref; label: string; icon: typeof Sun }[] = [{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }, { id: 'system', label: 'Match system', icon: Monitor }];
  return (
    <div className="stack">
      <Panel title="Appearance"><div className="theme-options" role="group" aria-label="Theme">{opts.map((o) => <button key={o.id} type="button" className="option-card" aria-pressed={theme === o.id} onClick={() => setTheme(o.id)}><o.icon size={20} aria-hidden />{o.label}</button>)}</div></Panel>
      <Panel title="Register"><Switch checked={scannerMode} onChange={(e) => setScannerMode(e.target.checked)} label="Capture barcode scanner input anywhere on the register" /></Panel>
      <Panel title="Data on this device" description="Catalog copy, held sales and unsynced sales are stored locally so the register keeps working offline.">
        <Button variant="danger-quiet" onClick={async () => { await purgeOfflineAccount(accountId); toast.show('Local data cleared for this account'); }}>Clear local data ({mode === 'demo' ? 'demo' : 'this account'})</Button>
        <p className="sf-hint" style={{ marginTop: 8 }}>This also deletes unsynced sales on this device. Signing out clears it automatically.</p>
      </Panel>
    </div>
  );
}

function DemoTools() {
  const { refresh, me } = useSession();
  const toast = useToast();
  const [outage, setOutage] = useState(false);
  const [controls, setControls] = useState<Awaited<ReturnType<typeof loadDemoControls>> | null>(null);
  useEffect(() => { void loadDemoControls().then((c) => { setControls(c); setOutage(c.isOutage()); }); }, []);
  if (!controls) return null;
  return (
    <Panel title="Demo tools" description="Only exists in the sandbox. Use these to see how the register handles problems.">
      <div className="stack" style={{ maxWidth: 560 }}>
        <Banner tone="demo" title="Sandbox.">Nothing here touches a real store.</Banner>
        <Field label="Act as role"><Select value={me?.role ?? 'owner'} onChange={async (e) => { controls.setRole(e.target.value as StorefrontRole); await refresh(); toast.show(`Now acting as ${e.target.value}`); }}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
        <Switch checked={outage} onChange={(e) => { controls.setOutage(e.target.checked); setOutage(e.target.checked); }} label="Simulate a server outage (503)" />
        <div className="row"><Button variant="secondary" onClick={() => { const v = controls.firstSingleUnitVariant(); if (v) { controls.sellOutside(v, 1); toast.show('Another register just sold the last unit.'); } else toast.show('No single-unit items left.'); }}>Simulate last unit sold elsewhere</Button>
          <Button variant="danger-quiet" onClick={() => { controls.reset(); toast.show('Demo data reset — reloading'); setTimeout(() => window.location.assign('/pos'), 400); }}>Reset demo data</Button></div>
      </div>
    </Panel>
  );
}

export function Settings() {
  const { me, mode } = useSession();
  const [tab, setTab] = useState('business');
  if (!me?.organization) return <div className="page"><EmptyState title="Finish setup first">Create your business and first store to unlock settings.</EmptyState></div>;
  const org = me.organization;
  return (
    <div className="page">
      <PageHead title="Settings" subtitle={org.name} />
      <Tabs label="Settings sections" value={tab} onChange={setTab} items={[
        { id: 'business', label: 'Business', panel: <Business /> },
        { id: 'tax', label: 'Tax & rounding', panel: <Tax /> },
        { id: 'receipt', label: 'Receipts', panel: <ReceiptSettings /> },
        { id: 'stores', label: 'Stores & registers', panel: <Stores /> },
        { id: 'team', label: 'Team', panel: <Team /> },
        { id: 'plan', label: 'Plan', panel: <PlanTab /> },
        { id: 'audit', label: 'Audit log', panel: <Panel title="Operational audit"><EmptyState title="Audit log isn't available yet">Stock adjustments are already traceable in Inventory → History. A full audit endpoint is needed from the backend track to list all staff actions here.</EmptyState></Panel> },
        { id: 'prefs', label: 'Appearance & device', panel: <Appearance /> },
        ...(mode === 'demo' ? [{ id: 'demo', label: 'Demo tools', panel: <DemoTools /> }] : []),
      ]} />
    </div>
  );
}

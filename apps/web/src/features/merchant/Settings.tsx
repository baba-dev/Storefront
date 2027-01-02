import { LoyaltySettings } from "./Wallet";
import { resetDemoShop } from '../../state/demo-reset';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { parseSettingsTab } from '../onboarding/progress';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Monitor, Moon, Plus, Printer, Sun } from 'lucide-react';
import { Banner, Button, DataGrid, Dialog, EmptyState, Field, Input, Panel, Select, StatusBadge, Switch, Tabs, Textarea, useToast } from '@storefront/ui';
import { roles, type StorefrontRole } from '@storefront/domain';
import type { AuditLogEntry, Organization, Receipt, Register, Store, TeamMember } from '../../api';
import { loadDemoControls } from '../../api';
import { useSession } from '../../state/session';
import { usePrefs, type PrinterTransport, type ThemePref } from '../../state/prefs';
import { PageHead } from '../../components/PageHead';
import { QueryBoundary } from '../../components/QueryBoundary';
import { describeError, type FriendlyError } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { minorDigits, parseMajor } from '../../lib/money';
import { purgeOfflineAccount } from '../../lib/offline-db';
import { disconnectHardwarePrinter, kickCashDrawerHardware, pairedPrinterLabel, pairSerialPrinter, pairUsbPrinter, printEscPosReceipt, printerCapabilities } from '../../lib/printer';
import { ReceiptDesignerView } from './ReceiptDesigner';
import { resizeLogo } from '../../lib/receipt/logo';
import { ShopSettingsSection } from '../shop/ShopSettingsSection';
import { shopAdminAvailable } from '../shop/ShopAdminGate';
import { useDemoShopOutlet } from '../shop/useDemoOutlet';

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

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function Business() {
  const { me } = useSession();
  const org = me!.organization!;
  const { save, busy, error } = useOrgSave();
  const [name, setName] = useState(org.name);
  const [taxId, setTaxId] = useState(org.taxId ?? '');
  const [fyStart, setFyStart] = useState(String(org.fiscalYearStartMonth ?? 4));
  const changed = name.trim() !== org.name || taxId.trim() !== (org.taxId ?? '') || Number(fyStart) !== (org.fiscalYearStartMonth ?? 4);
  return (
    <Panel title="Business" description="Your merchant identity and fiscal year receipt prefix settings.">
      <div className="stack" style={{ maxWidth: 520 }}>
        {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
        <Field label="Business name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Tax ID / GSTIN / VAT (optional)" hint="Printed on customer receipts when set."><Input value={taxId} maxLength={40} onChange={(e) => setTaxId(e.target.value)} /></Field>
        <Field label="Fiscal year starts" hint="Controls sequential receipt prefix (e.g. FY2627 for April, FY2026 for January).">
          <Select value={fyStart} onChange={(e) => setFyStart(e.target.value)}>
            {MONTHS.map((m, idx) => <option key={m} value={String(idx + 1)}>{m}</option>)}
          </Select>
        </Field>
        <Field label="Currency" hint="Currency is fixed once you start selling, so past sales stay correct."><Input value={org.currency} disabled /></Field>
        <Field label="Locale"><Input value={org.locale} disabled /></Field>
        <div><Button loading={busy} disabled={!name.trim() || !changed} onClick={() => void save({ name: name.trim(), taxId: taxId.trim() || null, fiscalYearStartMonth: Number(fyStart) })}>Save</Button></div>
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
  const { me, mode, api, refresh } = useSession();
  const toast = useToast();
  const org = me!.organization!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ReceiptDesignerView
      organization={org} stores={me!.stores} demo={mode === 'demo'} busy={busy} error={error}
      onUploadLogo={async (file) => api.uploadLogo(await resizeLogo(file))}
      onSave={async ({ template, logoUrl }) => {
        setBusy(true); setError(null);
        try { await api.updateOrganization({ receiptTemplate: template, logoUrl }); await refresh(); toast.show('Receipt template saved'); }
        catch (e) { setError(describeError(e).message); }
        finally { setBusy(false); }
      }}
      onSaveStore={async (id, patch) => {
        try { await api.updateStore(id, patch); await refresh(); toast.show('Store details saved'); }
        catch (e) { setError(describeError(e).message); }
      }}
    />
  );
}

function Stores() {
  const { api, refresh, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api.listStores() });
  const registers = useQuery({ queryKey: ['registers'], queryFn: () => api.listRegisters() });
  const [dlg, setDlg] = useState<'store' | 'register' | null>(null);
  const [name, setName] = useState(''); const [address, setAddress] = useState(''); const [code, setCode] = useState(''); const [storeId, setStoreId] = useState('');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (dlg === 'store') await api.createStore({ name: name.trim(), address: address.trim() || undefined, code: code.trim() || undefined }); else await api.createRegister({ storeId, name: name.trim() });
      await Promise.all([qc.invalidateQueries({ queryKey: ['stores'] }), qc.invalidateQueries({ queryKey: ['registers'] }), refresh()]);
      toast.show(dlg === 'store' ? 'Store created' : 'Register created'); setDlg(null); setName(''); setAddress(''); setCode('');
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const toggleStore = async (s: Store) => {
    try { await api.updateStore(s.id, { active: !s.active }); await Promise.all([qc.invalidateQueries({ queryKey: ['stores'] }), refresh()]); toast.show(s.active ? 'Store deactivated' : 'Store reactivated'); }
    catch (e) { toast.show(describeError(e).message, 'danger'); }
  };
  const toggleReg = async (r: Register) => {
    try { await api.updateRegister(r.id, { active: !r.active }); await qc.invalidateQueries({ queryKey: ['registers'] }); toast.show(r.active ? 'Register deactivated' : 'Register reactivated'); }
    catch (e) { toast.show(describeError(e).message, 'danger'); }
  };
  return (
    <div className="stack">
      <Panel title="Stores" flush actions={can('members:manage') ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setDlg('store'); setError(null); }}>Add store</Button> : undefined}>
        <QueryBoundary query={stores}>{(rows) => <DataGrid<Store> caption="Stores" rows={rows} rowKey={(s) => s.id} emptyTitle="No stores" columns={[
          { key: 'n', header: 'Name', render: (s) => <><span className="cell-strong">{s.name}</span>{s.code ? <span className="cell-sub">Code: {s.code}</span> : null}</> },
          { key: 'a', header: 'Address', render: (s) => s.address ?? '—' },
          { key: 's', header: 'Status', render: (s) => <StatusBadge tone={s.active ? 'success' : 'neutral'}>{s.active ? 'Active' : 'Inactive'}</StatusBadge> },
          { key: 'act', header: 'Actions', align: 'right', render: (s) => can('members:manage') ? <Button size="sm" variant="secondary" onClick={() => void toggleStore(s)}>{s.active ? 'Deactivate' : 'Activate'}</Button> : null },
        ]} />}</QueryBoundary>
      </Panel>
      <Panel title="Registers" flush actions={can('members:manage') ? <Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setDlg('register'); setStoreId(stores.data?.[0]?.id ?? ''); setError(null); }}>Add register</Button> : undefined}>
        <QueryBoundary query={registers}>{(rows) => <DataGrid<Register> caption="Registers" rows={rows} rowKey={(r) => r.id} emptyTitle="No registers" columns={[
          { key: 'n', header: 'Name', render: (r) => <span className="cell-strong">{r.name}</span> },
          { key: 's', header: 'Store', render: (r) => stores.data?.find((s) => s.id === r.storeId)?.name ?? '—' },
          { key: 'a', header: 'Status', render: (r) => <StatusBadge tone={r.active ? 'success' : 'neutral'}>{r.active ? 'Active' : 'Inactive'}</StatusBadge> },
          { key: 'act', header: 'Actions', align: 'right', render: (r) => can('members:manage') ? <Button size="sm" variant="secondary" onClick={() => void toggleReg(r)}>{r.active ? 'Deactivate' : 'Activate'}</Button> : null },
        ]} />}</QueryBoundary>
      </Panel>
      <Dialog open={dlg !== null} onClose={() => setDlg(null)} title={dlg === 'store' ? 'Add store' : 'Add register'} dismissible={!busy}
        footer={<><Button variant="secondary" onClick={() => setDlg(null)} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!name.trim() || (dlg === 'register' && !storeId)} onClick={submit}>Create</Button></>}>
        <div className="stack">{error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus /></Field>
          {dlg === 'store' ? (
            <>
              <Field label="Store code (for receipt numbers)" hint="Up to 6 letters/digits, e.g. MAIN or S01"><Input value={code} maxLength={12} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field>
              <Field label="Address"><Textarea value={address} onChange={(e) => setAddress(e.target.value)} style={{ minHeight: 72 }} /></Field>
            </>
          ) : <Field label="Store"><Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>{(stores.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>}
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
  const [pinTarget, setPinTarget] = useState<TeamMember | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [email, setEmail] = useState(''); const [role, setRole] = useState<StorefrontRole>('cashier');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const invite = async () => {
    setBusy(true); setError(null);
    try { await api.inviteMember({ email: email.trim(), role, storeIds: me!.stores.map((s) => s.id) }); await qc.invalidateQueries({ queryKey: ['team'] }); toast.show('Invitation sent'); setInviting(false); setEmail(''); }
    catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const change = async (m: TeamMember, patch: Partial<Pick<TeamMember, 'role' | 'status'>> & { pin?: string | null }) => {
    try { await api.updateMember(m.id, patch); await qc.invalidateQueries({ queryKey: ['team'] }); await qc.invalidateQueries({ queryKey: ['team-operators'] }); toast.show('Team updated'); } catch (e) { toast.show(describeError(e).message, 'danger'); }
  };
  const savePin = async () => {
    if (!pinTarget || !/^\d{4,6}$/.test(pinInput)) return;
    setBusy(true);
    try { await change(pinTarget, { pin: pinInput }); setPinTarget(null); setPinInput(''); }
    finally { setBusy(false); }
  };
  return (
    <Panel title="Team" description="Roles control what each person can do. Register PINs enable fast operator switching and manager overrides." flush actions={<Button size="sm" icon={<Plus size={16} aria-hidden />} onClick={() => { setInviting(true); setError(null); }}>Invite</Button>}>
      <QueryBoundary query={team}>{(rows) => (
        <DataGrid<TeamMember> caption="Team members" rows={rows} rowKey={(m) => m.id} emptyTitle="Just you so far" columns={[
          { key: 'n', header: 'Person', sortValue: (m) => m.name, render: (m) => <><span className="cell-strong">{m.name}</span><span className="cell-sub">{m.email}</span></> },
          { key: 'r', header: 'Role', render: (m) => m.role === 'owner' ? <StatusBadge tone="info">Owner</StatusBadge> : <Select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => void change(m, { role: e.target.value as StorefrontRole })} style={{ width: 'auto' }}>{roles.filter((r) => r !== 'owner').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select> },
          { key: 'p', header: 'PIN', render: (m) => <StatusBadge tone={m.hasPin ? 'success' : 'neutral'}>{m.hasPin ? 'PIN set' : 'No PIN'}</StatusBadge> },
          { key: 's', header: 'Status', render: (m) => <StatusBadge tone={m.status === 'active' ? 'success' : m.status === 'invited' ? 'warn' : 'neutral'}>{m.status}</StatusBadge> },
          { key: 'a', header: 'Actions', align: 'right', render: (m) => <div className="row" style={{ justifyContent: 'flex-end' }}><Button size="sm" variant="ghost" icon={<KeyRound size={14} aria-hidden />} onClick={() => { setPinTarget(m); setPinInput(''); }}>Set PIN</Button>{m.role === 'owner' ? null : <Button size="sm" variant="secondary" onClick={() => void change(m, { status: m.status === 'disabled' ? 'active' : 'disabled' })}>{m.status === 'disabled' ? 'Re-enable' : 'Disable'}</Button>}</div> },
        ]} />
      )}</QueryBoundary>
      <Dialog open={inviting} onClose={() => setInviting(false)} title="Invite a team member" dismissible={!busy} footer={<><Button variant="secondary" onClick={() => setInviting(false)} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!email.includes('@')} onClick={invite}>Send invitation</Button></>}>
        <div className="stack">{error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Field label="Email" required><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} data-autofocus /></Field>
          <Field label="Role" hint="Cashiers can sell; managers also handle returns, reports and settings."><Select value={role} onChange={(e) => setRole(e.target.value as StorefrontRole)}>{roles.filter((r) => r !== 'owner').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
        </div>
      </Dialog>
      <Dialog open={pinTarget !== null} onClose={() => setPinTarget(null)} title={`Set register PIN — ${pinTarget?.name ?? ''}`} dismissible={!busy}
        footer={<><Button variant="secondary" onClick={() => setPinTarget(null)} disabled={busy}>Cancel</Button>{pinTarget?.hasPin ? <Button variant="danger-quiet" disabled={busy} onClick={() => { void change(pinTarget, { pin: null }); setPinTarget(null); }}>Clear PIN</Button> : null}<Button loading={busy} disabled={!/^\d{4,6}$/.test(pinInput)} onClick={() => void savePin()}>Save PIN</Button></>}>
        <Field label="4–6 digit PIN" hint="Used on the register lock screen and for manager overrides.">
          <Input type="password" inputMode="numeric" maxLength={6} value={pinInput} onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))} data-autofocus />
        </Field>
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

function AuditTab() {
  const { api } = useSession();
  const q = useQuery({ queryKey: ['audit-log'], queryFn: () => api.listAuditLog() });
  return (
    <Panel title="Operational audit" description="Immutable security, register, cash, override and inventory audit trail." flush>
      <QueryBoundary query={q} rows={6}>{(res) => (
        <DataGrid<AuditLogEntry> caption="Audit log" rows={res.data} rowKey={(a) => a.id} emptyTitle="No audit entries yet"
          columns={[
            { key: 'w', header: 'When', render: (a) => formatDateTime(a.createdAt) },
            { key: 'a', header: 'Action', render: (a) => <StatusBadge tone="info">{a.action}</StatusBadge> },
            { key: 'u', header: 'Actor', render: (a) => a.actorEmail ?? a.actorId?.slice(0, 8) ?? 'System' },
            { key: 't', header: 'Target / detail', render: (a) => <small className="mono">{a.targetId ? a.targetId.slice(0, 8) : ''}{a.detailJson ? ` · ${a.detailJson.slice(0, 80)}` : ''}</small> },
          ]} />
      )}</QueryBoundary>
    </Panel>
  );
}

function Appearance() {
  const { theme, setTheme, scannerMode, setScannerMode, scanSound, setScanSound, registerDensity, setRegisterDensity, registerShortcuts, setRegisterShortcuts, printerTransport, setPrinterTransport, printerCols, setPrinterCols, autoPrintReceipt, setAutoPrintReceipt, autoKickDrawer, setAutoKickDrawer } = usePrefs();
  const { api, accountId, me, mode } = useSession();
  const toast = useToast();
  const [myPin, setMyPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [printerLabel, setPrinterLabel] = useState<string | null>(() => pairedPrinterLabel());
  const caps = printerCapabilities();
  const opts: { id: ThemePref; label: string; icon: typeof Sun }[] = [{ id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }, { id: 'system', label: 'Match system', icon: Monitor }];

  const saveMyPin = async () => {
    if (!/^\d{4,6}$/.test(myPin)) return;
    setPinBusy(true);
    try { await api.setMyPin(myPin); setMyPin(''); toast.show('Your register PIN was updated'); }
    catch (e) { toast.show(describeError(e).message, 'danger'); }
    finally { setPinBusy(false); }
  };

  const pairPrinter = async (kind: 'serial' | 'usb') => {
    try {
      const label = kind === 'serial' ? await pairSerialPrinter() : await pairUsbPrinter();
      setPrinterTransport(kind);
      setPrinterLabel(label);
      toast.show(label);
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Could not pair printer', 'danger');
    }
  };

  const testPrint = async () => {
    const sample: Receipt = {
      order: { id: 'test', number: 'TEST-000001', storeId: '', createdAt: new Date().toISOString(), status: 'completed', currency: me?.organization?.currency ?? 'INR', subtotalMinor: 10000, discountMinor: 0, taxMinor: 0, totalMinor: 10000, lines: [{ id: '1', variantId: '1', name: 'Printer Test Line', sku: 'TST-1', quantity: 1, unitPriceMinor: 10000, discountMinor: 0, taxMinor: 0, totalMinor: 10000 }], payments: [{ id: 'p', method: 'cash', amountMinor: 10000, changeMinor: 0 }] },
      store: { name: me?.stores[0]?.name ?? 'Storefront' },
      organization: { name: me?.organization?.name ?? 'Storefront', receiptHeader: me?.organization?.receiptHeader, receiptFooter: 'ESC/POS Test OK' },
      printedAt: new Date().toISOString(),
    };
    try {
      await printEscPosReceipt(sample, (m) => `${me?.organization?.currency ?? 'INR'} ${(m / 100).toFixed(2)}`, { transport: printerTransport, widthCols: printerCols, openDrawer: autoKickDrawer, demo: mode === 'demo' });
      toast.show('Test receipt sent');
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Test print failed', 'danger');
    }
  };

  return (
    <div className="stack">
      <Panel title="Appearance"><div className="theme-options" role="group" aria-label="Theme">{opts.map((o) => <button key={o.id} type="button" className="option-card" aria-pressed={theme === o.id} onClick={() => setTheme(o.id)}><o.icon size={20} aria-hidden />{o.label}</button>)}</div></Panel>
      <Panel title="My register PIN" description="Set a 4–6 digit PIN to lock/unlock shared counters quickly without signing out.">
        <div className="row" style={{ alignItems: 'flex-end', maxWidth: 420 }}>
          <Field label="New 4–6 digit PIN"><Input type="password" inputMode="numeric" maxLength={6} value={myPin} onChange={(e) => setMyPin(e.target.value.replace(/\D/g, '').slice(0, 6))} /></Field>
          <Button loading={pinBusy} disabled={!/^\d{4,6}$/.test(myPin)} onClick={() => void saveMyPin()}>Save PIN</Button>
        </div>
      </Panel>
      <Panel title="Thermal printer & cash drawer (ESC/POS)" description="Pair a direct ESC/POS thermal receipt printer via WebSerial or WebUSB, or use Browser Print.">
        <div className="stack" style={{ maxWidth: 560 }}>
          <div className="sf-form-grid">
            <Field label="Print transport">
              <Select value={printerTransport} onChange={(e) => setPrinterTransport(e.target.value as PrinterTransport)}>
                <option value="browser">Browser Print (80 mm / A4 PDF)</option>
                <option value="serial" disabled={!caps.webSerial}>WebSerial ESC/POS {caps.webSerial ? '' : '(Chromium required)'}</option>
                <option value="usb" disabled={!caps.webUsb}>WebUSB ESC/POS {caps.webUsb ? '' : '(Chromium required)'}</option>
              </Select>
            </Field>
            <Field label="Paper width">
              <Select value={String(printerCols)} onChange={(e) => setPrinterCols(e.target.value === '32' ? 32 : 48)}>
                <option value="48">80 mm (48 columns)</option>
                <option value="32">58 mm (32 columns)</option>
              </Select>
            </Field>
          </div>
          <Switch checked={autoPrintReceipt} onChange={(e) => setAutoPrintReceipt(e.target.checked)} label="Automatically print ESC/POS receipt after sale" />
          <Switch checked={autoKickDrawer} onChange={(e) => setAutoKickDrawer(e.target.checked)} label="Automatically open cash drawer on cash sales" />
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Button size="sm" variant="secondary" disabled={!caps.webSerial} onClick={() => void pairPrinter('serial')}>Pair Serial Printer</Button>
            <Button size="sm" variant="secondary" disabled={!caps.webUsb} onClick={() => void pairPrinter('usb')}>Pair USB Printer</Button>
            {printerTransport !== 'browser' ? (
              <>
                <Button size="sm" icon={<Printer size={15} aria-hidden />} onClick={() => void testPrint()}>Test Print</Button>
                <Button size="sm" variant="secondary" onClick={async () => { try { await kickCashDrawerHardware(printerTransport); toast.show('Drawer pulse sent'); } catch (e) { toast.show(e instanceof Error ? e.message : 'Drawer pulse failed', 'danger'); } }}>Kick Drawer</Button>
                <Button size="sm" variant="ghost" onClick={async () => { await disconnectHardwarePrinter(); setPrinterLabel(null); setPrinterTransport('browser'); }}>Disconnect</Button>
              </>
            ) : null}
          </div>
          {printerLabel ? <StatusBadge tone="success">{printerLabel}</StatusBadge> : null}
        </div>
      </Panel>
      <Panel title="Register"><div className="stack"><Switch checked={scannerMode} onChange={(e) => setScannerMode(e.target.checked)} label="Capture barcode scanner input anywhere on the register" /><Switch checked={scanSound} onChange={(e) => setScanSound(e.target.checked)} label="Play a short sound for accepted barcode scans" /><Field label="Product layout"><Select value={registerDensity} onChange={(e) => setRegisterDensity(e.target.value === 'compact' ? 'compact' : 'comfortable')}><option value="comfortable">Comfortable grid</option><option value="compact">Compact list</option></Select></Field><Field label="Register action shortcuts"><Select value={registerShortcuts} onChange={(e) => setRegisterShortcuts(e.target.value === 'alternate' ? 'alternate' : e.target.value === 'off' ? 'off' : 'default')}><option value="default">Default — F2 hold / F4 pay</option><option value="alternate">Alternate — F8 hold / F9 pay</option><option value="off">Off — use buttons</option></Select></Field><small>Device-local preference. Search and barcode entry are unchanged. Payment shortcuts only open the payment dialog.</small></div></Panel>
      <Panel title="Data on this device" description="Catalog copy, held sales and unsynced sales are stored locally so the register keeps working offline.">
        <Button variant="danger-quiet" onClick={async () => { await purgeOfflineAccount(accountId); toast.show('Local data cleared for this account'); }}>Clear local data ({mode === 'demo' ? 'demo' : 'this account'})</Button>
        <p className="sf-hint" style={{ marginTop: 8 }}>This also deletes unsynced sales on this device. Signing out clears it automatically.</p>
      </Panel>
    </div>
  );
}

function DemoTools() {
  const { refresh, me } = useSession();
  const qc = useQueryClient();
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
          <Button variant="danger-quiet" onClick={async () => { await resetDemoShop({ queryClient: qc, refresh }); toast.show('Demo data reset — reloading'); setTimeout(() => window.location.assign('/pos'), 400); }}>Reset demo data</Button></div>
      </div>
    </Panel>
  );
}

export function Settings() {
  const { me, mode, can } = useSession();
  const demoShop = useDemoShopOutlet();
  const [params, setParams] = useSearchParams();
  const [tab, setTabState] = useState<string>(() => parseSettingsTab(params.get('tab')) ?? 'business');
  /** Deep-linkable tabs mirror into ?tab= so onboarding (and bookmarks) can open them directly. */
  const setTab = (id: string) => { setTabState(id); setParams(parseSettingsTab(id) ? { tab: id } : {}, { replace: true }); };
  useEffect(() => { const next = parseSettingsTab(params.get('tab')); if (next) setTabState(next); }, [params]);
  if (!me?.organization) return <div className="page"><EmptyState title="Finish setup first">Create your business and first store to unlock settings.</EmptyState></div>;
  const org = me.organization;
  return (
    <div className="page">
      <PageHead art="gears" title="Settings" subtitle={org.name} />
      <Tabs label="Settings sections" value={tab} onChange={setTab} items={[
        { id: 'business', label: 'Business', panel: <Business /> },
        { id: 'tax', label: 'Tax & rounding', panel: <Tax /> },
        ...(mode === 'live' ? [{ id: 'loyalty', label: 'Loyalty', panel: <LoyaltySettings /> }] : []),
        { id: 'receipt', label: 'Receipts', panel: <ReceiptSettings /> },
        { id: 'stores', label: 'Stores & registers', panel: <Stores /> },
        { id: 'team', label: 'Team', panel: <Team /> },
        // Live mode and the demo outlets that have a shop (read-only there). Owners and managers only; the server re-checks.
        ...(shopAdminAvailable(mode, demoShop) && can('shop:manage') ? [{ id: 'shop', label: 'Online shop', panel: <ShopSettingsSection /> }] : []),
        { id: 'plan', label: 'Plan', panel: <PlanTab /> },
        { id: 'audit', label: 'Audit log', panel: <AuditTab /> },
        { id: 'prefs', label: 'Appearance & device', panel: <Appearance /> },
        ...(mode === 'demo' ? [{ id: 'demo', label: 'Demo tools', panel: <DemoTools /> }] : []),
      ]} />
    </div>
  );
}

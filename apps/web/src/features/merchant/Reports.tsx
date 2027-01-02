import { CreditReport } from "./Wallet";
import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Printer } from 'lucide-react';
import { Button, EmptyState, Field, Input, InfoTip, Segmented, Select, Switch, Tabs } from '@storefront/ui';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { PageHead } from '../../components/PageHead';
import { SavedViews } from '../../components/SavedViews';
import { describePeriod, isValidPeriod, PERIOD_OPTIONS, previousPeriod, resolvePeriod, type PeriodPreset } from '../../lib/period';
import { OverviewTab } from './reports/OverviewTab';
import { SalesTab } from './reports/SalesTab';
import { ProductsTab } from './reports/ProductsTab';
import { CategoriesTab } from './reports/CategoriesTab';
import { CustomersTab } from './reports/CustomersTab';
import { TaxesTab } from './reports/TaxesTab';
import { StaffTab } from './reports/StaffTab';
import { CashUpTab } from './reports/CashUpTab';
import { StockHealthTab } from './reports/StockHealthTab';
import { ScheduledTab } from './reports/ScheduledTab';
import type { ReportCtx } from './reports/shared';

const TABS = [
  { id: 'overview', label: 'Overview' }, { id: 'sales', label: 'Sales' }, { id: 'products', label: 'Products' }, { id: 'categories', label: 'Categories' },
  { id: 'customers', label: 'Customers' }, { id: 'tax', label: 'Tax' }, { id: 'staff', label: 'Staff' }, { id: 'cash', label: 'Cash-up' },
  { id: 'stock', label: 'Stock health' }, { id: 'email', label: 'Emailed' },
] as const;
type TabId = (typeof TABS)[number]['id'];
const PRESET_IDS = PERIOD_OPTIONS.map((p) => p.id);
/** Tabs about stock today or setup are not tied to the date range, so the range controls are dimmed there. */
const NO_RANGE: TabId[] = ['stock', 'email'];

export function Reports() {
  const { me, workspace, setStore } = useSession();
  const { currency, locale } = useMoney();
  const [params, setParams] = useSearchParams();
  const storeId = workspace.storeId;
  const tab = (TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview') as TabId;
  const preset = (PRESET_IDS.includes(params.get('range') as PeriodPreset) ? params.get('range') : '7d') as PeriodPreset;
  const compare = params.get('compare') !== '0';
  const custom = { from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const period = useMemo(() => resolvePeriod(preset, custom), [preset, custom.from, custom.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = isValidPeriod(period);
  const storeName = me?.stores.find((s) => s.id === storeId)?.name ?? '';

  const patch = (next: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(next)) { if (v === null) n.delete(k); else n.set(k, v); } return n; }, { replace: true });
  const choose = (id: PeriodPreset) => {
    if (id === 'custom') { const cur = resolvePeriod(preset, custom); patch({ range: 'custom', from: cur.from, to: cur.to }); } else patch({ range: id, from: null, to: null });
  };

  if (!storeId) return <div className="page"><EmptyState title="Choose a store">Reports are per store. Pick one from the top bar.</EmptyState></div>;

  const ctx: ReportCtx = { storeId, storeName, period, prev: valid ? previousPeriod(period) : null, compare, currency, locale };
  const panels: Record<TabId, ReactNode> = {
    overview: <div className="stack"><OverviewTab ctx={ctx} /><CreditReport /></div>, sales: <SalesTab ctx={ctx} />, products: <ProductsTab ctx={ctx} />, categories: <CategoriesTab ctx={ctx} />, customers: <CustomersTab ctx={ctx} />,
    tax: <TaxesTab ctx={ctx} />, staff: <StaffTab ctx={ctx} />, cash: <CashUpTab ctx={ctx} />, stock: <StockHealthTab ctx={ctx} />, email: <ScheduledTab ctx={ctx} />,
  };
  const rangeDisabled = NO_RANGE.includes(tab);
  const viewFilters = { tab, range: preset, compare, ...(preset === 'custom' ? { from: period.from, to: period.to } : {}) };

  return (
    <div className="page">
      <PageHead art="chart" eyebrow="Insights" title="Reports" subtitle={`${storeName || 'This store'} · ${valid ? describePeriod(period, locale) : 'Choose a valid date range'}`}
        actions={<><SavedViews scope="reports" current={viewFilters} hasFilters active={null} onApply={(_n, f) => patch({ tab: String(f.tab ?? 'overview'), range: String(f.range ?? '7d'), compare: f.compare === false ? '0' : null, from: f.from ? String(f.from) : null, to: f.to ? String(f.to) : null })} />
          <Button variant="secondary" icon={<Printer size={18} aria-hidden />} onClick={() => window.print()}>Print</Button></>} />
      <div className="report-bar sf-no-print">
        <div className="report-bar-inner" aria-disabled={rangeDisabled || undefined}>
          {(me?.stores.length ?? 0) > 1 ? <Field label="Store"><Select value={storeId} onChange={(e) => setStore(e.target.value)}>{(me?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field> : null}
          <Field label="Period"><Segmented label="Period" value={preset} onChange={choose} options={PERIOD_OPTIONS.map((p) => ({ id: p.id, label: p.label }))} /></Field>
          {preset === 'custom' ? (
            <>
              <Field label="From" error={!valid ? 'Start must be on or before the end.' : null}><Input type="date" value={period.from} max={period.to || undefined} onChange={(e) => patch({ from: e.target.value })} /></Field>
              <Field label="To"><Input type="date" value={period.to} min={period.from || undefined} onChange={(e) => patch({ to: e.target.value })} /></Field>
            </>
          ) : null}
          <div className="row" style={{ alignSelf: 'center' }}>
            <Switch label="Compare with previous period" checked={compare} onChange={(e) => patch({ compare: e.target.checked ? null : '0' })} />
            <InfoTip label="comparison">Shows the change against the period of equal length just before this one, for example the 7 days before a 7-day range.</InfoTip>
          </div>
          {rangeDisabled ? <span className="report-note">The date range does not apply to this tab.</span> : null}
        </div>
      </div>
      {!valid ? <EmptyState title="Check the dates">The start date must be on or before the end date.</EmptyState> : (
        <Tabs label="Report sections" value={tab} onChange={(id) => patch({ tab: id === 'overview' ? null : id })} items={TABS.map((t) => ({ id: t.id, label: t.label, panel: panels[t.id] }))} />
      )}
    </div>
  );
}

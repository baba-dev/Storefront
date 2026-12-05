import { useState } from 'react';
import { Link } from 'react-router';
import { Moon, Sun } from 'lucide-react';
import {
  Banner, Button, Checkbox, Combobox, DataGrid, Dialog, Dropdown, EmptyState, Field, Input, LoadingBlock, NumericKeypad, Panel, Select, Skeleton, Stat, StatusBadge, Switch, Tabs, Textarea, ToastProvider, useToast, IconButton,
} from '@storefront/ui';
import { usePrefs } from '../../state/prefs';

const swatches = ['canvas', 'surface', 'surface-soft', 'line', 'ink', 'muted', 'brand', 'brand-soft', 'erp-orange', 'accent', 'danger', 'warn', 'info', 'success', 'demo'];
function ToastDemo() { const t = useToast(); return <div className="row"><Button variant="secondary" onClick={() => t.show('Saved')}>Toast</Button><Button variant="secondary" onClick={() => t.show('Something failed', 'danger')}>Error toast</Button></div>; }

/** Living component gallery (route /gallery). Doubles as a visual-regression and contrast review surface. */
export function Gallery() {
  const { theme, setTheme } = usePrefs();
  const [dlg, setDlg] = useState(false); const [tab, setTab] = useState('a'); const [pad, setPad] = useState('');
  const [combo, setCombo] = useState<string | null>(null);
  return (
    <ToastProvider>
      <main className="page" id="main">
        <div className="page-head"><div><div className="eyebrow">Design system</div><h1>Component gallery</h1><p>Obsidian Ember tokens and primitives, in the current theme.</p></div>
          <div className="page-actions"><Link className="sf-btn sf-btn-ghost" to="/">Back to app</Link><Button variant="secondary" icon={theme === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light' : 'Dark'} mode</Button></div></div>
        <Panel title="Colour tokens" description="Semantic colors, neutral surfaces and ERP orange brand primitives."><div className="swatches">{swatches.map((s) => <div key={s} className="swatch" style={{ background: `var(--${s})` }}><span style={{ background: 'var(--surface)', color: 'var(--ink)', padding: '1px 5px', borderRadius: 4 }}>{s}</span></div>)}</div></Panel>
        <div className="gallery-grid">
          <Panel title="Buttons"><div className="row"><Button>Primary</Button><Button variant="secondary">Secondary</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Danger</Button><Button loading>Loading</Button><Button disabled>Disabled</Button><Button size="sm">Small</Button><Button size="lg">Large</Button></div></Panel>
          <Panel title="Status & banners"><div className="stack"><div className="row"><StatusBadge>Neutral</StatusBadge><StatusBadge tone="success">Success</StatusBadge><StatusBadge tone="warn">Warning</StatusBadge><StatusBadge tone="danger">Danger</StatusBadge><StatusBadge tone="info">Info</StatusBadge><StatusBadge tone="demo">Demo</StatusBadge></div><Banner tone="info" title="Info.">Helpful context.</Banner><Banner tone="warn" title="Warning.">Be careful.</Banner><Banner tone="danger" title="Error.">Something failed.</Banner><Banner tone="demo" title="Demo.">Sample data only.</Banner></div></Panel>
          <Panel title="Forms"><div className="stack"><Field label="Text" hint="Helper text"><Input placeholder="Type here" /></Field><Field label="With error" error="This field is required"><Input /></Field><Field label="Select"><Select><option>One</option><option>Two</option></Select></Field><Field label="Textarea"><Textarea /></Field><Checkbox label="Checkbox" /><Switch label="Switch" defaultChecked /><Combobox label="Combobox" value={combo} onChange={setCombo} placeholder="Search" options={[{ value: '1', label: 'Aarav Sharma', hint: 'Customer' }, { value: '2', label: 'Priya Mehta' }]} /></div></Panel>
          <Panel title="Numeric keypad (touch)"><div className="stack"><div className="pay-amount"><strong>{pad || '0'}</strong></div><NumericKeypad value={pad} onChange={setPad} /></div></Panel>
          <Panel title="Stats & skeletons"><div className="stack"><Stat label="Sales today" value="₹12,480.00" note="+8% vs yesterday" /><Skeleton height={16} width="70%" /><LoadingBlock rows={2} /></div></Panel>
          <Panel title="Tabs, menus, dialogs, toasts"><div className="stack"><Tabs label="Demo tabs" value={tab} onChange={setTab} items={[{ id: 'a', label: 'First', panel: 'First panel' }, { id: 'b', label: 'Second', panel: 'Second panel' }]} /><div className="row"><Dropdown trigger="Menu" entries={[{ id: '1', label: 'One', onSelect: () => undefined }, { id: '2', label: 'Two', onSelect: () => undefined }]} /><Button variant="secondary" onClick={() => setDlg(true)}>Open dialog</Button><IconButton label="Icon button"><Sun size={20} /></IconButton></div><ToastDemo /></div></Panel>
        </div>
        <Panel title="Data grid" flush><DataGrid caption="Sample" rows={[{ id: '1', n: 'Wireless earbuds', q: 12 }, { id: '2', n: 'Ceramic mug', q: 3 }]} rowKey={(r) => r.id} columns={[{ key: 'n', header: 'Item', sortValue: (r) => r.n, render: (r) => r.n }, { key: 'q', header: 'Qty', align: 'right', sortValue: (r) => r.q, render: (r) => r.q }]} /></Panel>
        <Panel title="Empty state"><EmptyState title="Nothing here yet">Helpful guidance on what to do next.</EmptyState></Panel>
        <Dialog open={dlg} onClose={() => setDlg(false)} title="Example dialog" description="Focus is trapped; Esc closes." footer={<Button onClick={() => setDlg(false)}>Done</Button>}><p>Dialog body content.</p></Dialog>
      </main>
    </ToastProvider>
  );
}

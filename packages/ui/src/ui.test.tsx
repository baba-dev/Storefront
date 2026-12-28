import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  AnnouncerProvider, useAnnounce, Button, Combobox, DataGrid, Delta, Dialog, Dropdown, Field, FilterChips, InfoTip, Input, NumericKeypad, Segmented, Stat, StatusBadge, Tabs, ToastProvider, Tooltip, useToast, applyKey,
} from './index';

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Pay</Button>);
    const btn = screen.getByRole('button', { name: 'Pay' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Field', () => {
  it('links label, hint and error to the control', () => {
    render(<Field label="Email" hint="We never share it" error="Required"><Input /></Field>);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    const described = input.getAttribute('aria-describedby')!.split(' ');
    expect(described).toHaveLength(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Required');
  });
});

describe('Dialog', () => {
  function Harness({ onClose = () => undefined }: { onClose?: () => void }) {
    return (
      <>
        <button>outside</button>
        <Dialog open onClose={onClose} title="Confirm" footer={<button>Done</button>}>
          <input aria-label="first" />
        </Dialog>
      </>
    );
  }
  it('labels itself, focuses inside and traps Tab', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const dialog = screen.getByRole('dialog', { name: 'Confirm' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });
  it('closes on Escape unless non-dismissible', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { rerender } = render(<Dialog open onClose={onClose} title="T"><p>x</p></Dialog>);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<Dialog open onClose={onClose} title="T" dismissible={false}><p>x</p></Dialog>);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('restores focus to the opener on close', async () => {
    const user = userEvent.setup();
    function Opener() {
      const [open, setOpen] = useState(false);
      return <><button onClick={() => setOpen(true)}>open</button><Dialog open={open} onClose={() => setOpen(false)} title="D"><button>inner</button></Dialog></>;
    }
    render(<Opener />);
    const opener = screen.getByText('open');
    await user.click(opener);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(opener).toHaveFocus();
  });
});

describe('Tabs', () => {
  it('supports arrow key navigation with roving tabindex', async () => {
    const user = userEvent.setup();
    function T() {
      const [v, setV] = useState('a');
      return <Tabs label="demo" value={v} onChange={setV} items={[{ id: 'a', label: 'A', panel: 'panel a' }, { id: 'b', label: 'B', panel: 'panel b' }]} />;
    }
    render(<T />);
    const a = screen.getByRole('tab', { name: 'A' });
    a.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('panel b');
    expect(a).toHaveAttribute('tabindex', '-1');
  });
});

describe('DataGrid', () => {
  const rows = [{ id: '1', n: 'Banana', q: 3 }, { id: '2', n: 'Apple', q: 10 }];
  it('sorts and exposes aria-sort', async () => {
    const user = userEvent.setup();
    render(<DataGrid caption="fruit" rows={rows} rowKey={(r) => r.id}
      columns={[{ key: 'n', header: 'Name', render: (r) => r.n, sortValue: (r) => r.n }, { key: 'q', header: 'Qty', render: (r) => r.q, align: 'right' }]} />);
    await user.click(screen.getByRole('button', { name: /Name/ }));
    const body = screen.getAllByRole('row').slice(1);
    expect(within(body[0]!).getByText('Apple')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'ascending');
  });
  it('shows an empty state and activates rows from keyboard', async () => {
    const user = userEvent.setup();
    const onRow = vi.fn();
    const { rerender } = render(<DataGrid caption="x" rows={[]} rowKey={(r: { id: string }) => r.id} columns={[]} emptyTitle="No fruit" />);
    expect(screen.getByText('No fruit')).toBeInTheDocument();
    rerender(<DataGrid caption="x" rows={[{ id: 'a' }]} rowKey={(r) => r.id} onRowActivate={onRow} columns={[{ key: 'id', header: 'ID', render: (r) => r.id }]} />);
    screen.getAllByRole('row')[1]!.focus();
    await user.keyboard('{Enter}');
    expect(onRow).toHaveBeenCalledWith({ id: 'a' });
  });
});

describe('Combobox', () => {
  it('filters and selects with the keyboard', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Combobox label="Customer" value={null} onChange={onChange} options={[{ value: '1', label: 'Aarav' }, { value: '2', label: 'Priya' }]} />);
    const box = screen.getByRole('combobox', { name: 'Customer' });
    await user.click(box);
    await user.type(box, 'pri');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('2');
  });
});

describe('Dropdown', () => {
  it('opens with keyboard navigation and runs the selected action', async () => {
    const user = userEvent.setup();
    const a = vi.fn(); const b = vi.fn();
    render(<Dropdown trigger="Menu" entries={[{ id: 'a', label: 'One', onSelect: a }, { id: 'b', label: 'Two', onSelect: b }]} />);
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(b).toHaveBeenCalled();
    expect(a).not.toHaveBeenCalled();
  });
});

describe('NumericKeypad', () => {
  it('applyKey handles digits, leading zeros, limits, back and clear', () => {
    expect(applyKey('', '0')).toBe('0');
    expect(applyKey('0', '5')).toBe('5');
    expect(applyKey('12', '3')).toBe('123');
    expect(applyKey('123456789', '1')).toBe('123456789');
    expect(applyKey('123', 'back')).toBe('12');
    expect(applyKey('123', 'clear')).toBe('');
    expect(applyKey('1', 'x')).toBe('1');
  });
  it('emits changes on press', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<NumericKeypad value="4" onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: '2' }));
    expect(onChange).toHaveBeenCalledWith('42');
  });
});

describe('Toast + Badge', () => {
  it('announces toasts via status role', async () => {
    const user = userEvent.setup();
    function Trigger() { const t = useToast(); return <button onClick={() => t.show('Saved')}>go</button>; }
    render(<ToastProvider><Trigger /></ToastProvider>);
    await user.click(screen.getByText('go'));
    expect(screen.getByRole('status')).toHaveTextContent('Saved');
  });
  it('renders status badge text', () => {
    render(<StatusBadge tone="warn">Low</StatusBadge>);
    expect(screen.getByText('Low')).toBeInTheDocument();
  });
});

describe('Toast action', () => {
  it('renders an action button that runs once and dismisses the toast', async () => {
    const onClick = vi.fn();
    function Trigger() { const t = useToast(); return <button onClick={() => t.show('Not in catalog', 'danger', { action: { label: 'Link…', onClick } })}>go</button>; }
    render(<ToastProvider><Trigger /></ToastProvider>);
    await userEvent.setup().click(screen.getByText('go'));
    expect(screen.getByRole('alert')).toHaveTextContent('Not in catalog');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Link…' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('a toast with an action lasts 15 s, and pauses while hovered or focused so slow readers can act', () => {
    vi.useFakeTimers();
    try {
      function Trigger() { const t = useToast(); return <button onClick={() => t.show('Not in catalog', 'danger', { action: { label: 'Link…', onClick: () => undefined } })}>go</button>; }
      render(<ToastProvider><Trigger /></ToastProvider>);
      act(() => { screen.getByText('go').click(); });
      const alert = screen.getByRole('alert');
      act(() => { vi.advanceTimersByTime(14_000); });
      expect(screen.getByRole('button', { name: 'Link…' })).toBeInTheDocument();
      fireEvent.mouseEnter(alert);
      act(() => { vi.advanceTimersByTime(120_000); });
      expect(screen.getByRole('button', { name: 'Link…' })).toBeInTheDocument();
      fireEvent.mouseLeave(alert);
      act(() => { vi.advanceTimersByTime(16_000); });
      expect(screen.queryByRole('button', { name: 'Link…' })).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe('Tooltip and InfoTip', () => {
  it('opens on focus, links the bubble to the trigger and closes on Escape', async () => {
    const user = userEvent.setup();
    render(<Tooltip content="Explains the button"><button>Trigger</button></Tooltip>);
    const trigger = screen.getByRole('button', { name: 'Trigger' });
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.tab();
    expect(trigger).toHaveFocus();
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('Explains the button');
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows on hover and stays hoverable until the pointer leaves', async () => {
    const user = userEvent.setup();
    render(<Tooltip content="Hover text"><button>Hover me</button></Tooltip>);
    await user.hover(screen.getByRole('button', { name: 'Hover me' }));
    expect(screen.getByRole('tooltip')).toBeInTheDocument();
    await user.unhover(screen.getByRole('button', { name: 'Hover me' }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('gives the info button a name that says what it explains', () => {
    render(<InfoTip label="Net revenue">Sales after refunds, excluding tax.</InfoTip>);
    expect(screen.getByRole('button', { name: 'About Net revenue' })).toBeInTheDocument();
  });

  it('a Stat shows its help and delta without breaking the label', () => {
    render(<Stat label="Orders" value="12" help="Completed sales" delta={<Delta current={12} previous={10} />} />);
    expect(screen.getByRole('button', { name: 'About Orders' })).toBeInTheDocument();
    expect(screen.getByText(/Up 20% versus previous period/)).toBeInTheDocument();
  });
});

describe('Delta', () => {
  it('reads a rise as good and a fall as bad by default', () => {
    const { rerender, container } = render(<Delta current={120} previous={100} />);
    expect(container.firstChild).toHaveClass('sf-delta-good');
    rerender(<Delta current={80} previous={100} />);
    expect(container.firstChild).toHaveClass('sf-delta-bad');
    expect(screen.getByText(/Down 20% versus previous period/)).toBeInTheDocument();
  });
  it('inverts the colour for measures where less is better, such as refunds', () => {
    const { container } = render(<Delta current={5} previous={10} invert />);
    expect(container.firstChild).toHaveClass('sf-delta-good');
  });
  it('never invents a percentage when the previous period had nothing', () => {
    const { container } = render(<Delta current={50} previous={0} />);
    expect(container.firstChild).toHaveClass('sf-delta-flat');
    expect(screen.getByText('New')).toBeInTheDocument();
  });
  it('renders nothing when there is no comparison', () => {
    const { container } = render(<Delta current={50} previous={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Segmented and FilterChips', () => {
  it('changes the selection and keeps one option checked', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Segmented label="Period" value="7" onChange={onChange} options={[{ id: '7', label: '7 days' }, { id: '30', label: '30 days' }]} />);
    expect(screen.getByRole('radio', { name: '7 days' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    expect(onChange).toHaveBeenCalledWith('30');
  });
  it('lists active filters, removes one and clears all', async () => {
    const user = userEvent.setup();
    const a = vi.fn(), b = vi.fn(), clear = vi.fn();
    render(<FilterChips chips={[{ id: 'a', label: 'Status: Completed', onRemove: a }, { id: 'b', label: 'Card', onRemove: b }]} onClear={clear} />);
    await user.click(screen.getByRole('button', { name: 'Remove filter: Card' }));
    expect(b).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(clear).toHaveBeenCalled();
  });
  it('renders nothing when no filter is active', () => {
    const { container } = render(<FilterChips chips={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('AnnouncerProvider', () => {
  it('delivers both priorities and cancels queued announcements when unmounted', () => {
    function Actions() {
      const announce = useAnnounce();
      return <button onClick={() => { announce('Added'); announce('Stock low', true); }}>Add</button>;
    }
    vi.useFakeTimers();
    try {
      const view = render(<AnnouncerProvider><Actions /></AnnouncerProvider>);
      const button = screen.getByRole('button');
      fireEvent.click(button);
      act(() => { vi.advanceTimersByTime(30); });
      expect(screen.getByRole('status')).toHaveTextContent('Added');
      expect(screen.getByRole('alert')).toHaveTextContent('Stock low');
      fireEvent.click(button);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

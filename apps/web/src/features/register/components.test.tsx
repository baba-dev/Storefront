import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontApiError } from '../../lib/api';
import { ErrorPanel } from '../../components/QueryBoundary';
import { receiptText } from '../../lib/receipt-text';
import { useCart } from '../../state/cart';
import { cashSuggestions } from './PayDialog';
import { useScanner } from './useScanner';
import type { Receipt } from '../../api';

function ScannerHarness({ onScan }: { onScan: (c: string) => void }) {
  useScanner({ enabled: true, onScan });
  const [v, setV] = useState('');
  return <><button>btn</button><input aria-label="field" value={v} onChange={(e) => setV(e.target.value)} /></>;
}
const key = (k: string) => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

describe('useScanner', () => {
  it('emits a code typed quickly and finished with Enter', () => {
    const onScan = vi.fn(); render(<ScannerHarness onScan={onScan} />);
    for (const c of '8901234') key(c);
    key('Enter');
    expect(onScan).toHaveBeenCalledWith('8901234');
  });
  it('ignores short buffers and keystrokes inside inputs', async () => {
    const onScan = vi.fn(); render(<ScannerHarness onScan={onScan} />);
    for (const c of '12') key(c);
    key('Enter');
    expect(onScan).not.toHaveBeenCalled();
    await userEvent.setup().type(screen.getByLabelText('field'), '123456{Enter}');
    expect(onScan).not.toHaveBeenCalled();
  });
});

describe('cash suggestions', () => {
  it('offers round-up amounts above the total only', () => {
    const s = cashSuggestions(4730, 'USD', 'en');
    expect(s.every((n) => n > 4730)).toBe(true);
    expect(s).toContain(5000);
  });
});

describe('cart store', () => {
  beforeEach(() => useCart.getState().clear());
  it('merges repeat adds, clamps discounts and removes at zero quantity', () => {
    const { add, setQty, setLineDiscount } = useCart.getState();
    const line = { variantId: 'v', name: 'Mug', sku: 'M', unitPriceMinor: 1000, taxRateBps: 0, trackStock: true };
    add(line); add(line);
    expect(useCart.getState().lines[0]!.quantity).toBe(2);
    setLineDiscount('v', 999_999);
    expect(useCart.getState().lines[0]!.discountMinor).toBe(2000);
    setQty('v', 1);
    expect(useCart.getState().lines[0]!.discountMinor).toBe(1000);
    setQty('v', 0);
    expect(useCart.getState().lines).toHaveLength(0);
  });
});

describe('ErrorPanel', () => {
  it('shows friendly copy and a retry for 503, none for 403', async () => {
    const retry = vi.fn();
    const { rerender } = render(<ErrorPanel error={new StorefrontApiError('X', 'raw internal', 503)} onRetry={retry} />);
    expect(screen.queryByText(/raw internal/)).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    rerender(<ErrorPanel error={new StorefrontApiError('FORBIDDEN', 'No', 403)} onRetry={retry} />);
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });
});

describe('receipt text', () => {
  const r = {
    order: { id: '1', number: 'A-1', createdAt: '2026-01-01T00:00:00Z', storeId: 's', status: 'completed', currency: 'USD', subtotalMinor: 1000, discountMinor: 0, taxMinor: 100, totalMinor: 1100, lines: [{ id: 'l', variantId: 'v', name: 'Mug', sku: 'M', quantity: 1, unitPriceMinor: 1000, discountMinor: 0, taxMinor: 100, totalMinor: 1100 }], payments: [{ id: 'p', method: 'cash', amountMinor: 2000, changeMinor: 900 }] },
    store: { name: 'Main' }, organization: { name: 'Shop' }, printedAt: '',
  } as Receipt;
  it('uses server data and flags demo receipts', () => {
    const t = receiptText(r, (n) => `$${(n / 100).toFixed(2)}`, { demo: true });
    expect(t).toContain('DEMO — NOT A REAL SALE');
    expect(t).toContain('TOTAL $11.00');
    expect(t).toContain('change $9.00');
  });
});

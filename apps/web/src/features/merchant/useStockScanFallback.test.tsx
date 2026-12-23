import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider, useScan, useScanHandler } from '../../lib/scan/ScanProvider';
import { useStockScanFallback } from './useStockScanFallback';

const seen = vi.fn();
let api: ReturnType<typeof useScan>;
function StockStub() { useScanHandler({ onScan: (e) => seen(e.code) }); return <p>stock tab</p>; }
function Page({ initial }: { initial: string }) {
  const [tab, setTab] = useState(initial);
  api = useScan();
  useStockScanFallback(tab, setTab);
  return <div>{tab === 'stock' ? <StockStub /> : <p>{tab} tab</p>}</div>;
}
const wrap = (initial: string) => render(<AnnouncerProvider><ToastProvider><ScanProvider><Page initial={initial} /></ScanProvider></ToastProvider></AnnouncerProvider>);

describe('useStockScanFallback', () => {
  it('a scan on another inventory tab opens Stock and looks the item up there (instead of falling through to the product page)', async () => {
    seen.mockReset(); wrap('history');
    act(() => api.dispatch('4006381333931', 'manual'));
    expect(await screen.findByText('stock tab')).toBeInTheDocument();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith('4006381333931'));
  });
  it('does nothing while the Stock tab handles scans itself', () => {
    seen.mockReset(); wrap('stock');
    act(() => api.dispatch('4006381333931', 'manual'));
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

import { useScan, useScanHandler } from '../../lib/scan/ScanProvider';

/**
 * Inventory's Stock tab owns scanning. On any other tab (history, valuation, a count with no draft…) nobody does, and the
 * app-wide default would navigate away to Products. Instead, bring the person to Stock and replay the scan there.
 * Runs just above the app-wide default, below every tab's own handler.
 */
export function useStockScanFallback(tab: string, setTab: (tab: string) => void) {
  const { dispatch } = useScan();
  useScanHandler({
    priority: -0.5,
    enabled: tab !== 'stock',
    onScan: (e) => { setTab('stock'); window.setTimeout(() => dispatch(e.code, 'manual'), 100); },
  });
}

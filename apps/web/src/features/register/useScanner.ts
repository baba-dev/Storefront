import { useEffect, useRef } from 'react';
import { attachWedge } from '../../lib/scan/wedge';
import { isRegisterEditable, registerOverlayOpen } from './interaction';

/**
 * Register-local keyboard-wedge capture (editable fields and open dialogs are left alone).
 * The app shell's ScanProvider is the app-wide equivalent; this stays for isolated use and tests.
 */
export function useScanner({ enabled, onScan, minLength = 4, maxGapMs = 80 }: { enabled: boolean; onScan: (code: string) => void; minLength?: number; maxGapMs?: number }) {
  const cb = useRef(onScan);
  cb.current = onScan;
  useEffect(() => {
    if (!enabled) return;
    return attachWedge({ onCode: (c) => cb.current(c), isBlocked: (e) => isRegisterEditable(e.target) || registerOverlayOpen(), minLength, maxGapMs });
  }, [enabled, minLength, maxGapMs]);
}

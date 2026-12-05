import { useEffect, useRef } from 'react';
import {isRegisterEditable,registerOverlayOpen} from './interaction';

/**
 * Keyboard-wedge barcode scanner capture.
 * Scanners "type" a code very quickly and finish with Enter. We buffer printable keys when focus is NOT in
 * an editable field, resetting if the gap between keys is human-slow, and emit on Enter.
 * Fields (including the register search box) are left alone: the search box has its own Enter-to-add handler.
 */
export function useScanner({ enabled, onScan, minLength = 4, maxGapMs = 80 }: { enabled: boolean; onScan: (code: string) => void; minLength?: number; maxGapMs?: number }) {
  const buffer = useRef('');
  const last = useRef(0);
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    buffer.current='';last.current=0;
    if (!enabled) return;
    const reset=()=>{buffer.current='';last.current=0;};
    const onKey = (e: KeyboardEvent) => {
      if(e.defaultPrevented||e.isComposing||e.repeat||e.ctrlKey||e.metaKey||e.altKey||isRegisterEditable(e.target)||registerOverlayOpen()){reset();return;}
      const now = performance.now();
      if (e.key === 'Enter') {
        const code = buffer.current;
        buffer.current = '';
        if (code.length >= minLength && now-last.current<=maxGapMs) { e.preventDefault(); e.stopPropagation(); cb.current(code); }
        return;
      }
      if (e.key.length !== 1) {reset();return;}
      if (now - last.current > maxGapMs) buffer.current = '';
      if(buffer.current.length>=128){reset();return;}
      buffer.current += e.key;
      last.current = now;
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur',reset);document.addEventListener('focusin',reset);
    return () => {window.removeEventListener('keydown', onKey, true);window.removeEventListener('blur',reset);document.removeEventListener('focusin',reset);reset();};
  }, [enabled, minLength, maxGapMs]);
}

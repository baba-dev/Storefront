import { useEffect, useRef } from 'react';

const isEditable = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
};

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
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return;
      const now = performance.now();
      if (e.key === 'Enter') {
        const code = buffer.current;
        buffer.current = '';
        if (code.length >= minLength) { e.preventDefault(); e.stopPropagation(); cb.current(code); }
        return;
      }
      if (e.key.length !== 1) return;
      if (now - last.current > maxGapMs) buffer.current = '';
      buffer.current += e.key;
      last.current = now;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [enabled, minLength, maxGapMs]);
}

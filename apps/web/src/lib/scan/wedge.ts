/**
 * Keyboard-wedge scanner capture. Scanners "type" a code very quickly and finish with Enter: keys more than
 * `maxGapMs` apart are human typing and reset the buffer. `isBlocked` lets the host exclude editable fields.
 */
export function attachWedge({ onCode, isBlocked, minLength = 4, maxGapMs = 80 }: {
  onCode: (code: string) => void; isBlocked: (e: KeyboardEvent) => boolean; minLength?: number; maxGapMs?: number;
}): () => void {
  let buffer = '';
  let last = 0;
  const reset = () => { buffer = ''; last = 0; };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isBlocked(e)) { reset(); return; }
    const now = performance.now();
    if (e.key === 'Enter' || e.key === 'Tab') {
      const code = buffer;
      buffer = '';
      if (code.length >= minLength && now - last <= maxGapMs) { e.preventDefault(); e.stopPropagation(); onCode(code); }
      return;
    }
    if (e.key.length !== 1) { reset(); return; }
    if (now - last > maxGapMs) buffer = '';
    if (buffer.length >= 128) { reset(); return; }
    buffer += e.key;
    last = now;
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', reset);
  document.addEventListener('focusin', reset);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', reset);
    document.removeEventListener('focusin', reset);
    reset();
  };
}

/** True when the keystroke times (ms) look like a scanner burst: enough keys, each within `maxGapMs` of the last. */
export function looksLikeBurst(stamps: readonly number[], minLength = 4, maxGapMs = 80): boolean {
  if (stamps.length < minLength) return false;
  for (let i = 1; i < stamps.length; i++) if (stamps[i]! - stamps[i - 1]! > maxGapMs) return false;
  return true;
}

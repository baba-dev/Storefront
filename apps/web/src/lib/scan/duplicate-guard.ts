import type { ScanSource } from './handler-stack';

/** The camera sees one barcode for many frames: the same camera code inside `windowMs` is a repeat. Wedge/manual never are. */
export function createDuplicateGuard(windowMs = 1500): (code: string, now: number, source: ScanSource) => boolean {
  let lastCode = '';
  let lastAt = -Infinity;
  return (code, now, source) => {
    if (source !== 'camera') return false;
    if (code === lastCode && now - lastAt < windowMs) return true;
    lastCode = code; lastAt = now; // only accepted reads re-arm the window
    return false;
  };
}

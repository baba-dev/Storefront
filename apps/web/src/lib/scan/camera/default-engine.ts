import type { ScanEngine } from './engine';
import { createNativeEngine } from './native-engine';

export async function makeDefaultEngine(): Promise<ScanEngine> {
  const native = await createNativeEngine();
  if (native) return native;
  return (await import('./zxing-engine')).createZxingEngine();
}

/** Loads the fallback chunk and initialises its wasm (the service worker caches both on first fetch) so camera scanning also works offline. */
export function warmCameraEngine(): void {
  if (typeof window === 'undefined') return;
  void createNativeEngine().then((n) => { if (!n) void import('./zxing-engine').then((m) => m.warmZxing()); }).catch(() => undefined);
}

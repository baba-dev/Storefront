import type { ScanEngine } from './engine';
import { createNativeEngine } from './native-engine';

export async function makeDefaultEngine(): Promise<ScanEngine> {
  const native = await createNativeEngine();
  if (native) return native;
  return (await import('./zxing-engine')).createZxingEngine();
}

/** Warms the fallback chunk (and its wasm, which the service worker then caches) so camera scanning also works offline. */
export function warmCameraEngine(): void {
  void createNativeEngine().then((n) => { if (!n) void import('./zxing-engine'); }).catch(() => undefined);
}

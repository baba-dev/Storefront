import { cropCentre, type ScanEngine } from './engine';

type BarcodeDetectorCtor = { new (o: { formats: string[] }): { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }; getSupportedFormats?: () => Promise<string[]> };
const REQUIRED = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];
const EXTRA = ['code_39', 'itf'];

/** The browser's own detector: fastest and adds no download. Null where missing (iPhone/iPad Safari) or lacking a retail format. */
export async function createNativeEngine(): Promise<ScanEngine | null> {
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  let supported: string[];
  try { supported = (await Ctor.getSupportedFormats?.()) ?? REQUIRED; } catch { return null; }
  if (!REQUIRED.every((f) => supported.includes(f))) return null;
  const detector = new Ctor({ formats: [...REQUIRED, ...EXTRA.filter((f) => supported.includes(f))] });
  const canvas = document.createElement('canvas');
  return {
    async detect(video) {
      const frame = cropCentre(video, canvas);
      if (!frame) return null;
      const found = await detector.detect(frame);
      return found[0]?.rawValue ?? null;
    },
    dispose() { /* nothing to release */ },
  };
}

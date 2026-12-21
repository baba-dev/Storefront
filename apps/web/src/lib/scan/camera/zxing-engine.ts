import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { cropCentre, type ScanEngine } from './engine';

/** Fallback engine (ZXing compiled to WebAssembly). Loaded on demand; the wasm file is bundled, never fetched from a CDN. */
export async function createZxingEngine(): Promise<ScanEngine> {
  await prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
    fireImmediately: true,
  });
  const canvas = document.createElement('canvas');
  return {
    async detect(video) {
      const frame = cropCentre(video, canvas);
      const ctx = frame?.getContext('2d', { willReadFrequently: true });
      if (!frame || !ctx) return null;
      const results = await readBarcodes(ctx.getImageData(0, 0, frame.width, frame.height), {
        formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF'], tryHarder: true, maxNumberOfSymbols: 1,
      });
      const hit = results.find((r) => r.isValid);
      return hit?.text ?? null;
    },
    dispose() { /* module stays warm for the next open */ },
  };
}

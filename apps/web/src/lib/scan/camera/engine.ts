export interface ScanEngine {
  /** Reads one barcode from the current video frame, or null. Must be cheap to call about 10 times a second. */
  detect(video: HTMLVideoElement): Promise<string | null>;
  dispose(): void;
}

/** Draws the central `fraction` of the video frame into `canvas` and returns it (null until the video has frames). */
export function cropCentre(video: HTMLVideoElement, canvas: HTMLCanvasElement, fraction = 0.8): HTMLCanvasElement | null {
  const { videoWidth: w, videoHeight: h } = video;
  if (video.readyState < 2 || !w || !h) return null;
  const sw = Math.round(w * fraction), sh = Math.round(h * fraction);
  canvas.width = sw; canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, Math.round((w - sw) / 2), Math.round((h - sh) / 2), sw, sh, 0, 0, sw, sh);
  return canvas;
}

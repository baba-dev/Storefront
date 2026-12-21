const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];
const MSG = 'Use a PNG, JPEG or WebP under 2 MB.';

/** Downscale a logo to at most `maxWidth` px wide and verify it fits the 2 MB media limit. */
export async function resizeLogo(file: File, maxWidth = 400): Promise<File> {
  if (!ALLOWED.includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error(MSG);
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxWidth / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (!blob || blob.size > 2 * 1024 * 1024) throw new Error(MSG);
  return new File([blob], file.name.replace(/\.\w+$/, '') + (type === 'image/png' ? '.png' : '.jpg'), { type });
}

import { describe, expect, it } from 'vitest';
import { resizeLogo } from './logo';

describe('resizeLogo', () => {
  it('rejects files that are not PNG, JPEG or WebP', async () => {
    await expect(resizeLogo(new File(['hi'], 'x.txt', { type: 'text/plain' }))).rejects.toThrow('Use a PNG, JPEG or WebP under 2 MB.');
  });
  it('rejects files over 10 MB before decoding', async () => {
    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'x.png', { type: 'image/png' });
    await expect(resizeLogo(big)).rejects.toThrow('Use a PNG, JPEG or WebP under 2 MB.');
  });
});
